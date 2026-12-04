"""Tests for stream analysis in api/_streams.py (HR histogram, GAP)."""
import pytest

import json

from _streams import (EFFORT_DISTANCES, STREAMS_VERSION, aerobic_decoupling, best_efforts, gap_pace,
                      hr_histogram, hr_profile, minetti_cost)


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
    # (hist_min, hist_sec, gap, best 1k/5k/10k/HM, hist_m, drift, efforts, streams_version, id)
    assert updates[0][0] == 150 and updates[0][-1] == 1
    assert updates[0][3] == pytest.approx(1000 / 3.0, abs=0.1)  # 2.1 km at 3 m/s → 1 km best only
    assert updates[0][4:7] == (None, None, None)
    assert updates[0][7] == [pytest.approx(2097, abs=1)]  # all metres at 150 bpm
    assert updates[0][8] is None  # 11.6 min: too short for decoupling
    assert set(json.loads(updates[0][9])) == {"400", "800", "1000", "1609"}
    assert updates[0][10] == STREAMS_VERSION


def test_sync_streams_marks_activity_without_streams(monkeypatch):
    import _streams
    monkeypatch.setattr(_streams.requests, "get", lambda url, **kw: _Resp(404))
    conn = _Conn([(7, 777)])
    assert _streams.sync_streams(conn, "tok") == 1
    updates = [p for sql, p in conn.sql if sql.startswith("UPDATE")]
    assert updates == [(None, None, None, None, None, None, None, None, None, None, STREAMS_VERSION, 7)]


def test_sync_streams_also_picks_rows_from_older_streams_version(monkeypatch):
    import _streams
    monkeypatch.setattr(_streams.requests, "get", lambda url, **kw: _Resp(404))
    conn = _Conn([])
    _streams.sync_streams(conn, "tok")
    select_sql, params = conn.sql[0]
    assert "streams_fetched_at IS NULL OR streams_version < %s" in select_sql
    assert params[0] == STREAMS_VERSION == 3


# ── best efforts (sliding window over distance + time) ──────────────────

def _track(segments, dt=1):
    """Streams from [(seconds, speed m/s), ...] sampled every dt s."""
    t, d = [0], [0.0]
    for secs, speed in segments:
        for _ in range(int(secs / dt)):
            t.append(t[-1] + dt)
            d.append(d[-1] + speed * dt)
    return {"time": t, "distance": d}


def test_best_efforts_steady_pace():
    s = _track([(1500, 1000 / 240)])  # 6.25 km at 4:00/km
    assert best_efforts(s) == {1000: pytest.approx(240, abs=0.2), 5000: pytest.approx(1200, abs=0.2)}


def test_best_efforts_finds_fast_km_inside_a_run():
    # 2 km easy (5:00/km), 1 km fast (3:30/km), 2 km easy
    s = _track([(600, 1000 / 300), (210, 1000 / 210), (660, 1000 / 300)])  # 5.2 km
    res = best_efforts(s)
    assert res[1000] == pytest.approx(210, abs=0.2)
    # Best 5 km keeps the fast km and drops 200 m (60 s) of easy running.
    assert res[5000] == pytest.approx(600 + 210 + 660 - 60, abs=0.5)


def test_best_efforts_interpolates_between_sparse_samples():
    # Samples every 7 s: a 1 km window rarely starts exactly on a sample.
    s = _track([(1400, 1000 / 280)], dt=7)
    assert best_efforts(s)[1000] == pytest.approx(280, abs=0.2)


def test_short_stop_counts_but_paused_recording_is_cut_out():
    # 4:00/km, a 25 s traffic-light stop at 500 m (samples continue, no distance)...
    light = _track([(120, 1000 / 240), (25, 0.0), (1500, 1000 / 240)])
    assert best_efforts(light)[1000] == pytest.approx(240, abs=0.2)  # best km avoids the stop
    whole = _track([(120, 1000 / 240), (25, 0.0), (125, 1000 / 240)])  # 1.02 km
    assert best_efforts(whole)[1000] == pytest.approx(240 + 25, abs=0.5)  # only km includes it
    # ...whereas a paused watch (a 5-minute hole in the samples) costs nothing.
    s = _track([(120, 1000 / 240)])
    t_end, d_end = s["time"][-1], s["distance"][-1]
    rest = _track([(120, 1000 / 240)])
    s["time"] += [t_end + 300 + x for x in rest["time"]]
    s["distance"] += [d_end + x for x in rest["distance"]]
    assert best_efforts(s)[1000] == pytest.approx(240, abs=0.5)


def test_gps_jump_is_ignored():
    s = _track([(600, 1000 / 300)])  # 2 km at 5:00/km
    # GPS glitch: +400 m in one second, then back to normal pace from there.
    i = 300
    s["distance"] = s["distance"][:i] + [x + 400 for x in s["distance"][i:]]
    # The jump sample's own ~3 m of real running goes too, hence ~1 s slower.
    assert best_efforts(s)[1000] == pytest.approx(300, abs=1.5)  # not ~180 s


def test_negative_and_missing_distance_samples_are_safe():
    s = _track([(400, 1000 / 300)])
    s["distance"][100] = s["distance"][99] - 50  # GPS correction backwards
    s["distance"][200] = None
    res = best_efforts(s)
    assert res[1000] >= 300 - 0.5


def test_best_efforts_omits_distances_longer_than_the_run():
    assert set(best_efforts(_track([(1300, 1000 / 240)]))) == {1000, 5000}
    assert best_efforts(_track([(100, 3.0)])) == {}
    assert best_efforts({}) == {}


# ── v3: metres per bpm, aerobic decoupling, long best efforts ──────────

def test_hr_profile_metres_per_bpm_are_grade_adjusted():
    flat = hr_profile(_steady(101, hr=140, speed=3.0))
    assert flat[0] == 140 and flat[1] == [100] and flat[2] == [pytest.approx(300)]
    uphill = hr_profile(_steady(101, hr=140, speed=3.0, grade=8))
    assert uphill[2][0] > 300  # climbing counts as more flat-equivalent metres


def test_hr_profile_without_grade_uses_raw_distance():
    s = _steady(11, hr=150, speed=2.0)
    del s["grade_smooth"]
    assert hr_profile(s) == (150, [10], [pytest.approx(20)])


def test_decoupling_zero_when_steady_and_positive_when_hr_drifts():
    n = 70 * 60
    assert aerobic_decoupling(_steady(n, hr=140, speed=3.0)) == pytest.approx(0, abs=0.01)
    drifting = [140 if i < n * 0.55 else 150 for i in range(n)]
    d = aerobic_decoupling(_steady(n, hr=drifting, speed=3.0))
    assert 4 < d < 8  # same pace, ~7 % more beats in the second half


def test_decoupling_none_for_short_runs_or_no_hr():
    assert aerobic_decoupling(_steady(45 * 60, hr=140)) is None  # 35 min after warm-up
    assert aerobic_decoupling(_steady(70 * 60)) is None


def test_best_efforts_full_curve_includes_marathon():
    s = _track([(3 * 3600, 42195 / (3 * 3600) * 1.01)])
    out = best_efforts(s, EFFORT_DISTANCES)
    assert set(out) == set(EFFORT_DISTANCES)
    assert out[400] < out[800] < out[1609] < out[42195] <= 3 * 3600
