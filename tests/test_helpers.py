"""Tests for request/response helpers in api/_db.py."""
import io

import pytest

from _db import BadRequest, read_json_body


class _FakeHeaders(dict):
    def get(self, key, default=None):  # http.client.HTTPMessage-style .get
        return super().get(key, default)


class _FakeHandler:
    def __init__(self, body: bytes, content_length=None):
        self.rfile = io.BytesIO(body)
        length = len(body) if content_length is None else content_length
        self.headers = _FakeHeaders({"Content-Length": str(length)})


def test_read_json_body_parses_object():
    h = _FakeHandler(b'{"a": 1, "b": "x"}')
    assert read_json_body(h) == {"a": 1, "b": "x"}


def test_read_json_body_empty_when_no_length():
    h = _FakeHandler(b"", content_length=0)
    assert read_json_body(h) == {}


def test_read_json_body_rejects_malformed_json():
    h = _FakeHandler(b"{not json")
    with pytest.raises(BadRequest):
        read_json_body(h)


def test_read_json_body_rejects_non_object():
    h = _FakeHandler(b"[1, 2, 3]")
    with pytest.raises(BadRequest):
        read_json_body(h)


def test_read_json_body_rejects_bad_content_length():
    h = _FakeHandler(b"{}")
    h.headers["Content-Length"] = "abc"
    with pytest.raises(BadRequest):
        read_json_body(h)


def test_get_conn_readonly_uses_pooled_url_and_read_only_session(monkeypatch):
    import _db
    calls = []

    class FakeConn:
        def __init__(self, url):
            self.url, self.session = url, None

        def set_session(self, **kw):
            self.session = kw

    monkeypatch.setattr(_db, "POSTGRES_URL", "postgres://direct")
    monkeypatch.setattr(_db, "POSTGRES_URL_POOLED", "postgres://pooler")
    monkeypatch.setattr(_db.psycopg2, "connect", lambda url: calls.append(url) or FakeConn(url))

    ro = _db.get_conn(readonly=True)
    rw = _db.get_conn()
    assert (ro.url, ro.session) == ("postgres://pooler", {"readonly": True})
    assert (rw.url, rw.session) == ("postgres://direct", None)


# Signed by server/auth.ts signSession({email, name, exp: 4102444800}, "test-secret") —
# the middleware and api/_db.py must agree on the cookie format.
TS_SESSION = (
    "eyJlbWFpbCI6InJ1bm5lckBleGFtcGxlLmNvbSIsIm5hbWUiOiJSdW5uZXIiLCJleHAiOjQxMDI0NDQ4MDB9"
    ".Kr1RnN9vaLtG7YDNEF7c3O8JEp0WEm72R9WDYjtuhb0"
)


@pytest.fixture
def session_env(monkeypatch):
    import _db
    monkeypatch.setattr(_db, "SESSION_SECRET", "test-secret")
    monkeypatch.setattr(_db, "ALLOWED_EMAIL", "runner@example.com")
    return _db


def test_session_cookie_signed_by_middleware_is_accepted(session_env):
    _db = session_env
    headers = {"Cookie": f"theme=dark; mcrun_session={TS_SESSION}"}
    assert _db.session_from_headers(headers)["name"] == "Runner"
    _db.verify_token(headers)       # write access, no Google call
    _db.verify_read_token(headers)  # read access


@pytest.mark.parametrize("cookie", [
    TS_SESSION[:-2] + "AA",                                  # bad signature
    "eyJlbWFpbCI6ImV2aWxAeC55eiIsImV4cCI6NDEwMjQ0NDgwMH0" + TS_SESSION[TS_SESSION.index("."):],  # swapped payload
    "nonsense",
    "",
])
def test_bad_session_cookie_is_rejected(session_env, cookie):
    assert session_env.session_from_headers({"Cookie": f"mcrun_session={cookie}"}) is None


def test_session_cookie_expiry_account_and_missing_secret(session_env, monkeypatch):
    _db = session_env
    headers = {"Cookie": f"mcrun_session={TS_SESSION}"}
    assert _db.session_from_headers(headers, now=4102444800) is None
    monkeypatch.setattr(_db, "ALLOWED_EMAIL", "someone@else")
    assert _db.session_from_headers(headers) is None
    monkeypatch.setattr(_db, "ALLOWED_EMAIL", "runner@example.com")
    monkeypatch.setattr(_db, "SESSION_SECRET", None)
    assert _db.session_from_headers(headers) is None
