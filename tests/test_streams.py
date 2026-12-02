"""Tests for stream analysis in api/_streams.py (HR histogram, GAP)."""
import pytest

from _streams import gap_pace, hr_histogram, minetti_cost


def _steady(n, dt=1, hr=None, speed=3.0, grade=0.0, moving=True):
    """n samples dt seconds apart at constant speed (m/s) and grade (%)."""
    s = {
        "time": [i * dt for i in range(n)],
        "distance": [i * dt * speed for i in range(n)],
        "grade_smooth": [grade] * n,
        "moving": [moving] * n,
    }
    if hr is not None:
        s["heartrate"] = hr if isinstance(hr, list) else [hr] * n
    return s


def test_hr_histogram_counts_seconds_per_bpm_and_trims():
    s = _steady(6, hr=[140, 140, 141, 141, 143, 143])
    # intervals close at samples 1..5 → bpm 140,141,141,143,143
    assert hr_histogram(s) == (140, [1, 2, 0, 2])


def test_hr_histogram_skips_pauses_and_non_moving_samples():
    s = {"time": [0, 1, 2, 100, 101], "heartrate": [150] * 5, "moving": [True, True, False, True, True]}
    # 1→2 not moving; 2→100 is a pause (>30 s); counted: 0→1 and 100→101
    assert hr_histogram(s) == (150, [2])


def test_hr_histogram_none_without_heartrate():
    assert hr_histogram(_steady(10)) is None


def test_minetti_flat_and_monotonic_uphill():
    assert minetti_cost(0) == pytest.approx(3.6)
    assert minetti_cost(0.1) > minetti_cost(0.05) > minetti_cost(0)
    assert minetti_cost(0.9) == minetti_cost(0.45)  # clamped


def test_gap_equals_pace_on_flat():
    s = _steady(400, speed=1000 / 300)  # 5:00 /km
    assert gap_pace(s) == pytest.approx(300, rel=1e-6)


def test_gap_faster_than_pace_uphill_and_slower_on_gentle_downhill():
    uphill = gap_pace(_steady(600, speed=2.0, grade=10))
    downhill = gap_pace(_steady(600, speed=2.0, grade=-5))
    flat = gap_pace(_steady(600, speed=2.0))
    assert uphill < flat  # climbing at 8:20/km is worth a faster flat pace
    assert downhill > flat  # gentle downhill is easier than flat


def test_gap_none_for_short_or_missing_streams():
    assert gap_pace(_steady(10)) is None
    assert gap_pace({"time": [0, 1]}) is None


class _Resp:
    def __init__(self, status, payload=None):
        self.status_code = status
        self._payload = payload or {}

    def json(self):
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            import requests
            raise requests.HTTPError(response=self)


class _Cur:
    def __init__(self, conn):
        self.conn = conn

    def execute(self, sql, params):
        self.conn.sql.append((" ".join(sql.split()), params))

    def fetchall(self):
        return self.conn.pending

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class _Conn:
    def __init__(self, pending):
        self.pending = pending
        self.sql = []

    def cursor(self):
        return _Cur(self)

    def commit(self):
        pass


def test_sync_streams_stops_on_rate_limit(monkeypatch):
    import _streams
    calls = []

    def fake_get(url, **kw):
        calls.append(url)
        if len(calls) == 1:
            s = _steady(700, hr=150, speed=3.0)
            return _Resp(200, {k: {"data": v} for k, v in s.items()})
        return _Resp(429)

    monkeypatch.setattr(_streams.requests, "get", fake_get)
    conn = _Conn([(1, 111), (2, 222), (3, 333)])
    assert _streams.sync_streams(conn, "tok") == 1
    assert len(calls) == 2  # third activity never requested
    updates = [p for sql, p in conn.sql if sql.startswith("UPDATE")]
    assert updates[0][0] == 150 and updates[0][3] == 1


def test_sync_streams_marks_activity_without_streams(monkeypatch):
    import _streams
    monkeypatch.setattr(_streams.requests, "get", lambda url, **kw: _Resp(404))
    conn = _Conn([(7, 777)])
    assert _streams.sync_streams(conn, "tok") == 1
    updates = [p for sql, p in conn.sql if sql.startswith("UPDATE")]
    assert updates == [(None, None, None, 7)]
