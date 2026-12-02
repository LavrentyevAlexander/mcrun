"""Tests for CTL/ATL training-load calculation in sync_strava.py.

`api/` is added to sys.path by the repo-root conftest.py.
"""
import math

from sync_strava import _ATL_TAU, _CTL_TAU, _load_series

K_CTL = 1 - math.exp(-1 / _CTL_TAU)
K_ATL = 1 - math.exp(-1 / _ATL_TAU)


def _ctl(efforts):
    s = _load_series(efforts)
    return [s[d][0] for d in sorted(s)]


def test_ctl_single_effort():
    assert _load_series([("2024-01-01", 100.0)]) == {
        "2024-01-01": (round(100 * K_CTL, 1), round(100 * K_CTL, 1), round(100 * K_ATL, 1)),
    }


def test_ctl_decays_over_time():
    scores = _ctl([("2024-01-01", 100.0), ("2024-02-01", 0.0)])
    assert scores[1] < scores[0]


def test_ctl_accumulates_daily_efforts():
    single = _ctl([("2024-01-01", 50.0)])
    double = _ctl([("2024-01-01", 50.0), ("2024-01-02", 50.0)])
    assert double[-1] > single[-1]


def test_ctl_zero_effort_no_accumulation():
    assert _ctl([("2024-01-01", 0.0), ("2024-01-02", 0.0)]) == [0.0, 0.0]


def test_ctl_long_gap_approaches_zero():
    scores = _ctl([("2024-01-01", 100.0), ("2025-01-01", 0.0)])
    assert scores[-1] < 100 * K_CTL * 0.01


def test_same_day_efforts_are_summed():
    # A run and a strength session on one day: the stored value must include both.
    split = _load_series([("2024-01-01", 60.0), ("2024-01-01", 40.0)])
    whole = _load_series([("2024-01-01", 100.0)])
    assert split == whole


def test_atl_reacts_faster_than_ctl():
    s = _load_series([(f"2024-01-{d:02d}", 100.0) for d in range(1, 8)])
    ctl, _delta, atl = s["2024-01-07"]
    assert atl > ctl  # a hard week builds fatigue faster than fitness → negative form
    # Eight weeks of steady training, then a two-week taper.
    from datetime import date, timedelta
    base = [((date(2024, 1, 1) + timedelta(days=i)).isoformat(), 100.0) for i in range(56)]
    s = _load_series(base + [("2024-03-10", 0.0)])
    ctl, _delta, atl = s["2024-03-10"]
    assert atl < ctl  # fatigue clears faster than fitness → positive form


def test_delta_is_change_from_decayed_previous_value():
    s = _load_series([("2024-01-01", 100.0), ("2024-01-03", 50.0)])
    prev = 100 * K_CTL * math.exp(-2 / _CTL_TAU)
    assert s["2024-01-03"][1] == round(50 * K_CTL, 1)
    assert s["2024-01-03"][0] == round(prev + 50 * K_CTL, 1)


class _FitnessCursor:
    def __init__(self, conn):
        self.conn = conn

    def execute(self, sql, params=None):
        pass

    def fetchall(self):
        return self.conn.rows

    def executemany(self, sql, params):
        self.conn.updates.extend(params)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class _FitnessConn:
    def __init__(self, rows):
        self.rows = rows  # (id, date, relative_effort)
        self.updates = []

    def cursor(self):
        return _FitnessCursor(self)

    def commit(self):
        pass


def test_recompute_updates_every_activity_on_a_shared_date(monkeypatch):
    """Two runs on one day (e.g. a double) must both get scores, with the
    end-of-day values — not just the first one, as a date-keyed dict did."""
    import sync_strava
    monkeypatch.setattr(sync_strava, "get_access_token", lambda: "tok")
    monkeypatch.setattr(sync_strava, "_fetch_all_strava_efforts", lambda tok: [
        ("2024-01-01", 30.0), ("2024-01-02", 40.0), ("2024-01-02", 20.0),
    ])
    conn = _FitnessConn([(1, "2024-01-01", 30), (2, "2024-01-02", 40), (3, "2024-01-02", 20)])
    sync_strava._recompute_fitness(conn)

    by_id = {u[3]: u[:3] for u in conn.updates}
    assert set(by_id) == {1, 2, 3}
    assert by_id[2] == by_id[3]
    expected = _load_series([("2024-01-01", 30.0), ("2024-01-02", 60.0)])["2024-01-02"]
    assert by_id[2] == expected


def test_recompute_falls_back_to_db_efforts_for_same_day_runs(monkeypatch):
    """Without Strava history, every DB run on a date still contributes."""
    import sync_strava

    def boom():
        raise RuntimeError("strava down")

    monkeypatch.setattr(sync_strava, "get_access_token", boom)
    conn = _FitnessConn([(1, "2024-01-01", 30), (2, "2024-01-01", 20)])
    sync_strava._recompute_fitness(conn)

    by_id = {u[3]: u[:3] for u in conn.updates}
    assert by_id[1] == by_id[2] == _load_series([("2024-01-01", 50.0)])["2024-01-01"]


def test_validate_helper():
    """Test the validate() helper from _db.py."""
    from _db import validate

    errors = validate({"name": "Test", "limit_km": 500}, {
        "name": {"required": True, "type": str, "min_len": 1},
        "limit_km": {"type": (int, float), "min": 0},
    })
    assert errors == []


def test_validate_missing_required():
    from _db import validate
    errors = validate({}, {"name": {"required": True, "type": str}})
    assert len(errors) == 1
    assert "name" in errors[0]


def test_validate_wrong_type():
    from _db import validate
    errors = validate({"limit_km": "notanumber"}, {"limit_km": {"type": (int, float)}})
    assert len(errors) == 1


def test_validate_min_value():
    from _db import validate
    errors = validate({"limit_km": -10}, {"limit_km": {"type": (int, float), "min": 0}})
    assert len(errors) == 1


def test_validate_empty_string_min_len():
    from _db import validate
    errors = validate({"name": "  "}, {"name": {"type": str, "min_len": 1}})
    assert len(errors) == 1
