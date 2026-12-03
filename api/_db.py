import base64
import hashlib
import hmac as _hmac
import json
import logging
import time
import os
import sys

# Ensure api/ directory is in path so _db is importable from any subdirectory
sys.path.insert(0, os.path.dirname(__file__))

import psycopg2
import psycopg2.extras

# Direct connection: syncs, writes and migrations.
POSTGRES_URL = os.environ.get("POSTGRES_URL_NON_POOLING") or os.environ.get("POSTGRES_URL")
# Neon's pgbouncer pooler (transaction mode): read-only endpoints.
POSTGRES_URL_POOLED = os.environ.get("POSTGRES_URL") or os.environ.get("POSTGRES_URL_NON_POOLING")
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID")
ALLOWED_EMAIL = os.environ.get("ALLOWED_EMAIL")
# Static bearer token for read-only consumers (scripts, other agents) — accepted by
# verify_read_token() on GET endpoints only, never by verify_token() on writes.
READONLY_TOKEN = os.environ.get("READONLY_TOKEN")
# Signs the mcrun_session cookie set by middleware.ts (server/auth.ts) at sign-in.
SESSION_SECRET = os.environ.get("SESSION_SECRET")
SESSION_COOKIE = "mcrun_session"

log = logging.getLogger("mcrun")


class BadRequest(Exception):
    """Raised for malformed client input — maps to HTTP 400."""


def get_conn(readonly: bool = False):
    """readonly=True: pooled URL and READ ONLY transactions (psycopg2 sends
    BEGIN READ ONLY per transaction, which is safe behind pgbouncer's
    transaction pooling). Default: direct URL, for anything that writes."""
    url = POSTGRES_URL_POOLED if readonly else POSTGRES_URL
    if not url:
        raise RuntimeError("POSTGRES_URL is not set")
    conn = psycopg2.connect(url)
    if readonly:
        conn.set_session(readonly=True)
    return conn


def _b64url_decode(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def session_from_headers(headers, now: float | None = None) -> dict | None:
    """The signed session cookie's payload, or None if absent/invalid/expired.

    Same format as server/auth.ts: <b64url(json)>.<b64url(HMAC-SHA256(SESSION_SECRET, b64url(json)))>.
    """
    if not SESSION_SECRET:
        return None
    value = None
    for part in (headers.get("Cookie") or "").split(";"):
        name, _, val = part.strip().partition("=")
        if name == SESSION_COOKIE:
            value = val
    if not value or value.count(".") != 1:
        return None
    body, sig = value.split(".")
    expected = _hmac.new(SESSION_SECRET.encode(), body.encode(), hashlib.sha256).digest()
    try:
        if not _hmac.compare_digest(_b64url_decode(sig), expected):
            return None
        payload = json.loads(_b64url_decode(body))
    except (ValueError, TypeError):
        return None
    if not isinstance(payload, dict) or not isinstance(payload.get("exp"), (int, float)):
        return None
    if payload["exp"] <= (time.time() if now is None else now):
        return None
    if ALLOWED_EMAIL and payload.get("email") != ALLOWED_EMAIL:
        return None
    return payload


def verify_token(headers):
    """Write access: the signed session cookie, or a Google ID token as Bearer."""
    if session_from_headers(headers):
        return

    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token
    import requests as _requests

    auth = headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        raise PermissionError("Unauthorized")
    token = auth[7:]

    # Always use a fresh session so we fetch current Google signing certificates
    # rather than relying on a potentially stale module-level cache.
    # Retried once in case of a transient cert-not-found during key rotation.
    last_err = None
    for _ in range(2):
        try:
            request = google_requests.Request(session=_requests.Session())
            idinfo = id_token.verify_oauth2_token(token, request, GOOGLE_CLIENT_ID)
            break
        except ValueError as e:
            last_err = e
            if "Certificate for key id" not in str(e):
                raise PermissionError(str(e))
    else:
        raise PermissionError(str(last_err))

    if ALLOWED_EMAIL and idinfo.get("email") != ALLOWED_EMAIL:
        raise PermissionError("Forbidden")


def verify_read_token(headers):
    """Auth for read-only GETs: the READONLY_TOKEN, or whatever verify_token() accepts."""
    import hmac

    auth = headers.get("Authorization", "")
    if READONLY_TOKEN and auth.startswith("Bearer ") and hmac.compare_digest(
        auth[7:].encode(), READONLY_TOKEN.encode()
    ):
        return
    verify_token(headers)


def send_json(handler, status, data, extra_headers: dict | None = None):
    body = json.dumps(data, default=str).encode()
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    if extra_headers:
        for k, v in extra_headers.items():
            handler.send_header(k, v)
    handler.end_headers()
    handler.wfile.write(body)


def read_json_body(handler) -> dict:
    """Read and parse a JSON request body. Raises BadRequest on malformed input."""
    try:
        length = int(handler.headers.get("Content-Length", 0) or 0)
    except (TypeError, ValueError):
        raise BadRequest("Invalid Content-Length header")
    if length <= 0:
        return {}
    raw = handler.rfile.read(length)
    try:
        data = json.loads(raw)
    except (ValueError, TypeError):
        raise BadRequest("Request body must be valid JSON")
    if not isinstance(data, dict):
        raise BadRequest("Request body must be a JSON object")
    return data


# Exception class names that carry no sensitive detail and map to a friendly message.
_SAFE_ERROR_MESSAGES = {
    "OperationalError": "Database temporarily unavailable. Please try again.",
    "InterfaceError": "Database temporarily unavailable. Please try again.",
    "ConnectionError": "Upstream service unavailable. Please try again.",
    "Timeout": "Upstream service timed out. Please try again.",
    "ConnectTimeout": "Upstream service timed out. Please try again.",
    "ReadTimeout": "Upstream service timed out. Please try again.",
}


def send_error(handler, exc, status: int = 500):
    """Log the real exception server-side; return a non-leaking message to the client."""
    log.exception("Unhandled error: %s", exc)
    resp = getattr(exc, "response", None)
    status_code = getattr(resp, "status_code", None)
    if status_code:
        # Preserve the upstream HTTP status (e.g. 429) without leaking the URL/body.
        message = f"Upstream service error (HTTP {status_code})"
    else:
        message = _SAFE_ERROR_MESSAGES.get(type(exc).__name__, "Internal server error")
    send_json(handler, status, {"error": message})


def validate(payload: dict, rules: dict) -> list[str]:
    """Return list of validation error strings.

    rules: { field_name: {"required": bool, "type": type, "min_len": int, "min": number} }
    """
    errors = []
    for field, opts in rules.items():
        val = payload.get(field)
        if opts.get("required") and (val is None or val == ""):
            errors.append(f"'{field}' is required")
            continue
        if val is None:
            continue
        expected_type = opts.get("type")
        if expected_type and not isinstance(val, expected_type):
            type_name = (
                " or ".join(t.__name__ for t in expected_type)
                if isinstance(expected_type, tuple)
                else expected_type.__name__
            )
            errors.append(f"'{field}' must be {type_name}")
            continue
        if opts.get("min_len") and isinstance(val, str) and len(val.strip()) < opts["min_len"]:
            errors.append(f"'{field}' must not be empty")
        if opts.get("min") is not None and isinstance(val, (int, float)) and val < opts["min"]:
            errors.append(f"'{field}' must be >= {opts['min']}")
    return errors
