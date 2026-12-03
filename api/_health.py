"""Per-night sleep / HRV / resting-HR history from Garmin → daily_health.

Not a deployed endpoint (underscore prefix) — called from sync_garmin.sync_garmin().

Each sync:
  1. re-fetches the last RECENT_NIGHTS nights (Garmin fills sleep score, HRV
     and readiness in with a delay, so a fresh row is often incomplete);
  2. backfills nights missing from the table — or stored by an older
     PARSER_VERSION — newest → oldest, up to HISTORY_DAYS back, capped at
     `limit` nights (BACKFILL_LIMIT) and `budget_sec` seconds.

A night is one get_sleep_data call (its response already carries overnight HRV,
resting HR and body-battery change); HRV / resting-HR endpoints are only hit
when the sleep response lacks them. Training readiness is fetched for recent
nights only.

Stopping: 429 (rate limit) and 401/403 (auth) stop the whole run and are
reported to the caller — a 429 arms the existing Garmin ban circuit breaker.
Any other failure of the sleep call leaves the night unstored, so it is
retried next run. Only a night Garmin answered successfully with no sleep in
it (watch not worn) is stored as an empty row, so the backfill moves on.
"""
import logging
import time
from datetime import date, datetime, timedelta, timezone

RECENT_NIGHTS = 3
HISTORY_DAYS = 365
# History backfill is off until the parsed values have been checked against
# Garmin Connect on live data; only the last RECENT_NIGHTS are refreshed.
BACKFILL_LIMIT = 0

# Bump when parse_* changes what it extracts: rows stored by an older version
# count as missing for the backfill and are re-fetched and fully overwritten.
PARSER_VERSION = 1

FIELDS = (
    "sleep_score", "sleep_sec", "deep_sec", "light_sec", "rem_sec", "awake_sec",
    "sleep_start", "sleep_end", "hrv_avg", "hrv_status", "resting_hr",
    "avg_sleep_stress", "respiration_avg", "body_battery_charged", "training_readiness",
)


class StopSync(Exception):
    """Garmin answered 429 or 401/403 — stop calling it for this run."""

    def __init__(self, reason: str, detail: str):
        super().__init__(detail)
        self.reason = reason  # "rate_limited" | "auth_failed"


def _num(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    if isinstance(v, str):
        try:
            return float(v)
        except ValueError:
            return None
    return None


def _int(v):
    n = _num(v)
    return int(round(n)) if n is not None else None


def _local_ts(ms):
    """Garmin '*TimestampLocal' (ms of local wall time, encoded as if UTC) → naive datetime."""
    n = _num(ms)
    if n is None or n <= 0:
        return None
    return datetime.fromtimestamp(n / 1000, tz=timezone.utc).replace(tzinfo=None)


def parse_sleep(raw) -> dict:
    """get_sleep_data response → daily_health fields it carries."""
    if not isinstance(raw, dict):
        return {}
    dto = raw.get("dailySleepDTO") or {}
    scores = dto.get("sleepScores") or {}
    overall = scores.get("overall") or {}
    out = {
        "sleep_score": _int(overall.get("value") if isinstance(overall, dict) else None),
        "sleep_sec": _int(dto.get("sleepTimeSeconds")),
        "deep_sec": _int(dto.get("deepSleepSeconds")),
        "light_sec": _int(dto.get("lightSleepSeconds")),
        "rem_sec": _int(dto.get("remSleepSeconds")),
        "awake_sec": _int(dto.get("awakeSleepSeconds")),
        "sleep_start": _local_ts(dto.get("sleepStartTimestampLocal")),
        "sleep_end": _local_ts(dto.get("sleepEndTimestampLocal")),
        "avg_sleep_stress": _num(dto.get("avgSleepStress")),
        "respiration_avg": _num(dto.get("averageRespirationValue")),
        "hrv_avg": _num(raw.get("avgOvernightHrv")),
        "hrv_status": raw.get("hrvStatus") if isinstance(raw.get("hrvStatus"), str) else None,
        "resting_hr": _int(raw.get("restingHeartRate")),
        "body_battery_charged": _int(raw.get("bodyBatteryChange")),
    }
    # No sleep recorded → Garmin returns zeros / an empty DTO.
    if not out["sleep_sec"]:
        for k in ("sleep_sec", "deep_sec", "light_sec", "rem_sec", "awake_sec", "sleep_start", "sleep_end"):
            out[k] = None
    return {k: v for k, v in out.items() if v is not None}


def parse_hrv(raw) -> dict:
    """get_hrv_data response → {"hrv_avg", "hrv_status"} (whatever is present)."""
    summary = (raw or {}).get("hrvSummary") if isinstance(raw, dict) else None
    if not isinstance(summary, dict):
        return {}
    out = {"hrv_avg": _num(summary.get("lastNightAvg")), "hrv_status": summary.get("status")}
    return {k: v for k, v in out.items() if v is not None}


def parse_rhr(raw) -> dict:
    """get_rhr_day response → {"resting_hr"}."""
    if not isinstance(raw, dict):
        return {}
    entries = ((raw.get("allMetrics") or {}).get("metricsMap") or {}).get("WELLNESS_RESTING_HEART_RATE") or []
    v = _int(entries[0].get("value")) if entries and isinstance(entries[0], dict) else None
    if v is None:
        v = _int(raw.get("restingHeartRate"))
    return {"resting_hr": v} if v else {}


def parse_readiness(raw) -> dict:
    """get_training_readiness response → {"training_readiness"}: the morning score.

    The list holds every recalculation of the day (newest first); the one made
    on waking reflects the night, later ones also reflect the day's activity.
    """
    entries = raw if isinstance(raw, list) else [raw] if isinstance(raw, dict) else []
    entries = [e for e in entries if isinstance(e, dict) and _num(e.get("score")) is not None]
    if not entries:
        return {}
    morning = next((e for e in entries if e.get("inputContext") == "AFTER_WAKEUP_RESET"), entries[-1])
    return {"training_readiness": _int(morning["score"])}


def dates_to_fetch(today: date, existing: set, recent: int = RECENT_NIGHTS,
                   history_days: int = HISTORY_DAYS, limit: int = BACKFILL_LIMIT) -> tuple[list, list]:
    """(recent nights to refresh, missing older nights to backfill — newest first, ≤ limit).

    `existing` holds nights stored by the current PARSER_VERSION."""
    recent_dates = [today - timedelta(days=i) for i in range(recent)]
    backfill = []
    for i in range(recent, history_days + 1):
        if len(backfill) >= limit:
            break
        d = today - timedelta(days=i)
        if d not in existing:
            backfill.append(d)
    return recent_dates, backfill


def _stop_reason(e: Exception) -> str | None:
    """'rate_limited' / 'auth_failed' when the error means no further call can succeed."""
    msg, name = str(e), type(e).__name__
    if "429" in msg or "TooManyRequests" in name:
        return "rate_limited"
    if "Authentication" in name or "(401)" in msg or "(403)" in msg:
        return "auth_failed"
    return None


def _call(fetch, ds):
    try:
        return fetch(ds)
    except Exception as e:
        reason = _stop_reason(e)
        if reason:
            raise StopSync(reason, str(e)) from e
        raise


def fetch_night(client, d: date, with_readiness: bool) -> dict:
    """All daily_health fields for the night ending on `d`. Raises StopSync on 429/401/403;
    other failures of the main sleep call propagate, secondary calls are best-effort."""
    ds = d.isoformat()
    row = parse_sleep(_call(client.get_sleep_data, ds))

    extra = []
    if "hrv_avg" not in row:
        extra.append((client.get_hrv_data, parse_hrv))
    if "resting_hr" not in row:
        extra.append((client.get_rhr_day, parse_rhr))
    if with_readiness:
        extra.append((client.get_training_readiness, parse_readiness))
    for fetch, parse in extra:
        try:
            for k, v in parse(_call(fetch, ds)).items():
                row.setdefault(k, v)
        except StopSync:
            raise
        except Exception as e:
            logging.warning("Garmin %s for %s failed: %s", fetch.__name__, ds, e)
    return row


def save_night(conn, d: date, row: dict):
    """Upsert by date, stamped with PARSER_VERSION.

    Same parser version: a field missing from this fetch keeps its stored value
    (Garmin fills nights in late). Different version: the row is overwritten,
    so values from a buggy parser don't survive a re-fetch.
    """
    cols = ", ".join(FIELDS)
    placeholders = ", ".join(["%s"] * len(FIELDS))
    updates = ", ".join(
        f"{f} = CASE WHEN daily_health.parser_version IS DISTINCT FROM EXCLUDED.parser_version"
        f" THEN EXCLUDED.{f} ELSE COALESCE(EXCLUDED.{f}, daily_health.{f}) END"
        for f in FIELDS
    )
    with conn.cursor() as cur:
        cur.execute(
            f"""
            INSERT INTO daily_health (date, {cols}, parser_version, synced_at)
            VALUES (%s, {placeholders}, %s, NOW())
            ON CONFLICT (date) DO UPDATE SET {updates},
                parser_version = EXCLUDED.parser_version, synced_at = NOW()
            """,
            (d, *[row.get(f) for f in FIELDS], PARSER_VERSION),
        )
    conn.commit()


def sync_health(conn, client, today: date, budget_sec: float = 8.0, limit: int = BACKFILL_LIMIT) -> dict:
    """Refresh recent nights and backfill history. Returns counts and why the run stopped early, if it did."""
    with conn.cursor() as cur:
        cur.execute(
            "SELECT date FROM daily_health WHERE date >= %s AND parser_version = %s",
            (today - timedelta(days=HISTORY_DAYS), PARSER_VERSION),
        )
        existing = {r[0] for r in cur.fetchall()}
    recent, backfill = dates_to_fetch(today, existing, limit=limit)

    started = time.monotonic()
    result = {"recent": 0, "backfilled": 0, "rate_limited": False, "auth_failed": False}
    for d, key in [(d, "recent") for d in recent] + [(d, "backfilled") for d in backfill]:
        # Recent nights always run; the time budget only caps the backfill.
        if key == "backfilled" and time.monotonic() - started > budget_sec:
            break
        try:
            row = fetch_night(client, d, with_readiness=key == "recent")
        except StopSync as e:
            logging.warning("Garmin health sync stopped at %s (%s): %s", d, e.reason, e)
            result[e.reason] = True
            break
        except Exception as e:
            logging.warning("Garmin sleep data for %s failed, retrying next run: %s", d, e)
            continue
        save_night(conn, d, row)
        result[key] += 1
    return result
