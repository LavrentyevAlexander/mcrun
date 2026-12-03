"""Tests for the sleep / recovery history sync in api/_health.py."""
from datetime import date, datetime, timedelta

import pytest

import _health
from _health import (
    dates_to_fetch, fetch_night, parse_hrv, parse_readiness, parse_rhr, parse_sleep, sync_health,
)

# Trimmed real-shaped get_sleep_data response.
SLEEP = {
    "dailySleepDTO": {
        "calendarDate": "2026-12-02",
        "sleepTimeSeconds": 26_100,
        "deepSleepSeconds": 5_400,
        "lightSleepSeconds": 14_400,
        "remSleepSeconds": 6_300,
        "awakeSleepSeconds": 900,
        # 2026-12-01 23:30 and 2026-12-02 07:00 local wall time, encoded as UTC ms.
        "sleepStartTimestampLocal": 1_796_167_800_000,
        "sleepEndTimestampLocal": 1_796_194_800_000,
        "avgSleepStress": 14.0,
        "averageRespirationValue": 13.5,
        "sleepScores": {"overall": {"value": 82, "qualifierKey": "GOOD"}},
    },
    "avgOvernightHrv": 61.0,
    "hrvStatus": "BALANCED",
    "restingHeartRate": 47,
    "bodyBatteryChange": 58,
}


def test_parse_sleep_full_night():
    row = parse_sleep(SLEEP)
    assert row == {
        "sleep_score": 82, "sleep_sec": 26_100, "deep_sec": 5_400, "light_sec": 14_400,
        "rem_sec": 6_300, "awake_sec": 900,
        "sleep_start": datetime(2026, 12, 1, 23, 30), "sleep_end": datetime(2026, 12, 2, 7, 0),
        "avg_sleep_stress": 14.0, "respiration_avg": 13.5,
        "hrv_avg": 61.0, "hrv_status": "BALANCED", "resting_hr": 47, "body_battery_charged": 58,
    }


def test_parse_sleep_no_sleep_recorded():
    # Watch not worn: Garmin still answers, with zeros and no score.
    raw = {"dailySleepDTO": {"sleepTimeSeconds": 0, "deepSleepSeconds": 0, "sleepStartTimestampLocal": None},
           "restingHeartRate": 49}
    assert parse_sleep(raw) == {"resting_hr": 49}


@pytest.mark.parametrize("raw", [None, [], "x", {}])
def test_parse_sleep_garbage(raw):
    assert parse_sleep(raw) == {}


def test_parse_hrv():
    assert parse_hrv({"hrvSummary": {"lastNightAvg": 58, "status": "UNBALANCED"}}) == {
        "hrv_avg": 58, "hrv_status": "UNBALANCED",
    }
    assert parse_hrv(None) == {}
    assert parse_hrv({"hrvSummary": None}) == {}


def test_parse_rhr_metrics_map():
    raw = {"allMetrics": {"metricsMap": {"WELLNESS_RESTING_HEART_RATE": [{"value": 46.0}]}}}
    assert parse_rhr(raw) == {"resting_hr": 46}
    assert parse_rhr({"allMetrics": {"metricsMap": {}}}) == {}


def test_parse_readiness_prefers_morning_score():
    raw = [
        {"score": 40, "inputContext": "UPDATE_REALTIME_VARIABLES"},  # after a hard session
        {"score": 78, "inputContext": "AFTER_WAKEUP_RESET"},
    ]
    assert parse_readiness(raw) == {"training_readiness": 78}
    # No wake-up entry → earliest (last) one.
    assert parse_readiness([{"score": 40}, {"score": 70}]) == {"training_readiness": 70}
    assert parse_readiness([]) == {}


def test_dates_to_fetch_recent_and_missing_history():
    today = date(2026, 12, 3)
    existing = {today - timedelta(days=i) for i in (3, 4, 6)}
    recent, backfill = dates_to_fetch(today, existing, limit=3)
    assert recent == [date(2026, 12, 3), date(2026, 12, 2), date(2026, 12, 1)]
    # Newest first, skipping nights already stored.
    assert backfill == [today - timedelta(days=5), today - timedelta(days=7), today - timedelta(days=8)]


def test_dates_to_fetch_stops_at_history_limit():
    today = date(2026, 12, 3)
    existing = {today - timedelta(days=i) for i in range(3, 30)}
    _recent, backfill = dates_to_fetch(today, existing, history_days=30, limit=10)
    assert backfill == [today - timedelta(days=30)]


# ── sync_health with fakes ──────────────────────────────────────────────

class _Cursor:
    def __init__(self, conn):
        self.conn = conn

    def execute(self, sql, params=None):
        if sql.lstrip().startswith("INSERT"):
            self.conn.saved.append(params)

    def fetchall(self):
        return [(d,) for d in self.conn.existing]

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class _Conn:
    def __init__(self, existing=()):
        self.existing = set(existing)
        self.saved = []

    def cursor(self):
        return _Cursor(self)

    def commit(self):
        pass

    def saved_dates(self):
        return [p[0] for p in self.saved]


class _Client:
    """Fake Garmin client: sleep responses per date, optional failures."""

    def __init__(self, fail=None, sleep=None):
        self.fail = fail or {}
        self.sleep = sleep or {}
        self.calls = []

    def _call(self, name, ds):
        self.calls.append((name, ds))
        if (name, ds) in self.fail:
            raise self.fail[(name, ds)]

    def get_sleep_data(self, ds):
        self._call("sleep", ds)
        return self.sleep.get(ds, SLEEP)

    def get_hrv_data(self, ds):
        self._call("hrv", ds)
        return {"hrvSummary": {"lastNightAvg": 50, "status": "LOW"}}

    def get_rhr_day(self, ds):
        self._call("rhr", ds)
        return {}

    def get_training_readiness(self, ds):
        self._call("readiness", ds)
        return [{"score": 66, "inputContext": "AFTER_WAKEUP_RESET"}]


TODAY = date(2026, 12, 3)


def test_sync_refreshes_recent_nights_even_if_stored():
    conn = _Conn(existing={TODAY - timedelta(days=i) for i in range(0, 400)})
    client = _Client()
    res = sync_health(conn, client, TODAY)
    assert res == {"recent": 3, "backfilled": 0, "rate_limited": False, "auth_failed": False}
    assert conn.saved_dates() == [TODAY, TODAY - timedelta(days=1), TODAY - timedelta(days=2)]
    # Readiness only for recent nights; HRV/RHR endpoints skipped when sleep has them.
    assert {c[0] for c in client.calls} == {"sleep", "readiness"}


def test_sync_backfills_limited_newest_first():
    conn = _Conn()
    client = _Client()
    res = sync_health(conn, client, TODAY, limit=4)
    assert res["backfilled"] == 4
    assert conn.saved_dates()[3:] == [TODAY - timedelta(days=i) for i in range(3, 7)]
    assert not any(c == ("readiness", (TODAY - timedelta(days=3)).isoformat()) for c in client.calls)


def test_sync_backfill_respects_time_budget(monkeypatch):
    ticks = iter(range(0, 100, 5))  # each monotonic() call advances 5 s
    monkeypatch.setattr(_health.time, "monotonic", lambda: next(ticks))
    conn = _Conn()
    res = sync_health(conn, _Client(), TODAY, budget_sec=8.0, limit=10)
    assert res["recent"] == 3  # recent nights are never cut by the budget
    assert res["backfilled"] < 10


def test_sync_stops_on_rate_limit():
    night = (TODAY - timedelta(days=4)).isoformat()
    client = _Client(fail={("sleep", night): RuntimeError("Rate limit exceeded: 429 Too Many Requests")})
    conn = _Conn()
    res = sync_health(conn, client, TODAY, limit=10)
    assert res == {"recent": 3, "backfilled": 1, "rate_limited": True, "auth_failed": False}
    assert ("sleep", (TODAY - timedelta(days=5)).isoformat()) not in client.calls


class GarminConnectAuthenticationError(Exception):
    """Same name as garminconnect's — _health matches on it without importing the library."""


@pytest.mark.parametrize("err", [
    GarminConnectAuthenticationError("Authentication failed: 401 Unauthorized"),
    RuntimeError("API client error (403): Forbidden"),
])
def test_sync_stops_on_auth_error_without_storing(err):
    client = _Client(fail={("sleep", (TODAY - timedelta(days=1)).isoformat()): err})
    conn = _Conn()
    res = sync_health(conn, client, TODAY, limit=10)
    assert res == {"recent": 1, "backfilled": 0, "rate_limited": False, "auth_failed": True}
    assert conn.saved_dates() == [TODAY]  # the failed night is not stored as "no data"
    assert ("sleep", (TODAY - timedelta(days=2)).isoformat()) not in client.calls


def test_sync_auth_error_on_secondary_call_also_stops():
    bare = {"dailySleepDTO": {"sleepTimeSeconds": 25_000}}
    ds = TODAY.isoformat()
    client = _Client(sleep={ds: bare}, fail={("hrv", ds): RuntimeError("API client error (401): expired")})
    conn = _Conn()
    res = sync_health(conn, client, TODAY)
    assert res["auth_failed"] and conn.saved == []


def test_only_successful_empty_answers_are_stored_empty():
    transient = (TODAY - timedelta(days=3)).isoformat()
    bad_request = (TODAY - timedelta(days=4)).isoformat()
    no_sleep = (TODAY - timedelta(days=5)).isoformat()
    client = _Client(
        fail={
            ("sleep", transient): RuntimeError("Connection reset"),
            ("sleep", bad_request): RuntimeError("API client error (400): bad date"),
        },
        sleep={no_sleep: {"dailySleepDTO": {"sleepTimeSeconds": 0}}},
    )
    conn = _Conn()
    sync_health(conn, client, TODAY, limit=3)
    saved = dict((p[0], p) for p in conn.saved)
    assert date.fromisoformat(transient) not in saved
    assert date.fromisoformat(bad_request) not in saved
    empty = dict(zip(_health.FIELDS, saved[date.fromisoformat(no_sleep)][1:]))
    sleep_fields = ("sleep_score", "sleep_sec", "deep_sec", "light_sec", "rem_sec", "awake_sec", "sleep_start", "sleep_end")
    assert all(empty[f] is None for f in sleep_fields)  # stored, but with no sleep in it


def test_backfill_runs_by_default():
    conn = _Conn()
    res = sync_health(conn, _Client(), TODAY)
    assert _health.BACKFILL_LIMIT == 10
    assert res["backfilled"] == 10
    assert conn.saved_dates()[3:] == [TODAY - timedelta(days=i) for i in range(3, 13)]


def _real_garmin_errors():
    # The exceptions garminconnect.Garmin.connectapi actually raises for these statuses.
    from garminconnect import (
        GarminConnectAuthenticationError, GarminConnectConnectionError, GarminConnectTooManyRequestsError,
    )
    return [
        (GarminConnectTooManyRequestsError("Rate limit exceeded: 429 Client Error"), "rate_limited"),
        (GarminConnectAuthenticationError("Authentication failed: 401 Client Error"), "auth_failed"),
        (GarminConnectConnectionError("API client error (403): 403 Client Error: Forbidden"), "auth_failed"),
    ]


@pytest.mark.parametrize("err,reason", _real_garmin_errors())
@pytest.mark.parametrize("endpoint", ["sleep", "hrv"])
def test_backfill_with_default_limit_stops_on_real_garmin_errors(err, reason, endpoint):
    """With backfill on, a 401/403/429 mid-history stops the run: nothing after it is
    requested, and the failing night is not stored as an empty one."""
    failing = TODAY - timedelta(days=5)
    ds = failing.isoformat()
    # For the hrv case the sleep answer lacks HRV, so the fallback endpoint is called and fails.
    sleep = {ds: {"dailySleepDTO": {"sleepTimeSeconds": 25_000}}} if endpoint == "hrv" else {}
    client = _Client(sleep=sleep, fail={(endpoint, ds): err})
    conn = _Conn()
    res = sync_health(conn, client, TODAY)
    assert res[reason] is True
    assert res["backfilled"] == 2  # nights 3 and 4
    assert failing not in conn.saved_dates()
    assert not any(c[1] < ds for c in client.calls)  # no older night was asked for


def test_rows_from_older_parser_version_are_refetched():
    # sync_health only counts rows of the current PARSER_VERSION as present —
    # the SELECT filters on it, so stale rows come back as backfill candidates.
    stale = TODAY - timedelta(days=3)
    recent, backfill = dates_to_fetch(TODAY, existing=set(), limit=1)
    assert backfill == [stale]

    executed = []

    class Cur(_Cursor):
        def execute(self, sql, params=None):
            executed.append((sql, params))

    class Conn(_Conn):
        def cursor(self):
            return Cur(self)

    sync_health(Conn(), _Client(), TODAY)
    select_sql, select_params = executed[0]
    assert "parser_version = %s" in select_sql and select_params[-1] == _health.PARSER_VERSION


def test_fetch_night_falls_back_to_hrv_and_rhr_endpoints():
    bare = {"dailySleepDTO": {"sleepTimeSeconds": 25_000}}
    client = _Client(sleep={"2026-12-01": bare})
    row = fetch_night(client, date(2026, 12, 1), with_readiness=False)
    assert row["hrv_avg"] == 50 and row["hrv_status"] == "LOW"
    assert "resting_hr" not in row
    assert [c[0] for c in client.calls] == ["sleep", "hrv", "rhr"]


def test_secondary_failure_keeps_sleep_data():
    bare = {"dailySleepDTO": {"sleepTimeSeconds": 25_000}}
    client = _Client(sleep={"2026-12-01": bare}, fail={("hrv", "2026-12-01"): RuntimeError("boom")})
    row = fetch_night(client, date(2026, 12, 1), with_readiness=False)
    assert row == {"sleep_sec": 25_000}


def test_upsert_stamps_parser_version_and_overwrites_older_versions():
    executed = []

    class Cur(_Cursor):
        def execute(self, sql, params=None):
            executed.append((sql, params))

    class Conn(_Conn):
        def cursor(self):
            return Cur(self)

    _health.save_night(Conn(), TODAY, {"sleep_sec": 1})
    sql, params = executed[0]
    assert params[0] == TODAY and params[-1] == _health.PARSER_VERSION
    assert len(params) == 2 + len(_health.FIELDS)
    # Same version → keep stored values for missing fields; other version → overwrite.
    assert "IS DISTINCT FROM EXCLUDED.parser_version THEN EXCLUDED.sleep_sec" in sql
    assert "COALESCE(EXCLUDED.sleep_sec, daily_health.sleep_sec)" in sql


# ── read-only token ─────────────────────────────────────────────────────

def test_read_only_token_accepted_for_reads_only(monkeypatch):
    import _db
    monkeypatch.setattr(_db, "READONLY_TOKEN", "s3cret")

    def google_rejects(headers):
        raise PermissionError("Unauthorized")

    monkeypatch.setattr(_db, "verify_token", google_rejects)
    _db.verify_read_token({"Authorization": "Bearer s3cret"})  # no raise
    with pytest.raises(PermissionError):
        _db.verify_read_token({"Authorization": "Bearer wrong"})


def test_write_auth_does_not_know_the_read_only_token():
    # Write endpoints call verify_token(), which only accepts Google ID tokens.
    import inspect
    import _db
    assert "READONLY_TOKEN" not in inspect.getsource(_db.verify_token)


def test_read_only_token_unset_never_matches(monkeypatch):
    import _db
    monkeypatch.setattr(_db, "READONLY_TOKEN", None)
    monkeypatch.setattr(_db, "verify_token", lambda h: (_ for _ in ()).throw(PermissionError("x")))
    with pytest.raises(PermissionError):
        _db.verify_read_token({"Authorization": "Bearer "})
