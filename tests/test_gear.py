"""Tests for Strava gear upsert / adoption of manually added shoes (sync_strava.py)."""
import sync_strava
from sync_strava import upsert_gear


class _Cur:
    def __init__(self):
        self.sql = []

    def execute(self, sql, params=None):
        self.sql.append((" ".join(sql.split()), params))

    def fetchone(self):
        return {"id": 7}


def test_upsert_tries_to_adopt_a_manual_row_before_inserting():
    cur = _Cur()
    assert upsert_gear(cur, "g123", "ASICS Novablast 6", 0.0) == 7
    (adopt, adopt_params), (insert, insert_params) = cur.sql
    assert adopt.startswith("UPDATE gear SET strava_id = %s")
    assert "strava_id IS NULL" in adopt                       # only manual rows
    assert "NOT EXISTS (SELECT 1 FROM gear WHERE strava_id = %s)" in adopt  # never once linked
    assert "lower(regexp_replace(btrim(name)" in adopt        # case/spacing-insensitive name match
    assert adopt_params == ("g123", "g123", "ASICS Novablast 6")
    assert insert.startswith("INSERT INTO gear") and "ON CONFLICT (strava_id)" in insert
    assert insert_params == ("g123", "ASICS Novablast 6", 0.0)


class _Resp:
    def __init__(self, status, data):
        self.status_code, self._data = status, data

    def json(self):
        return self._data


def test_summary_profile_without_shoes_is_reported(monkeypatch, caplog):
    monkeypatch.setattr(sync_strava.requests, "get", lambda *a, **k: _Resp(200, {"id": 1, "resource_state": 2}))
    assert sync_strava.fetch_all_athlete_shoes("tok") == []
    assert "profile:read_all" in caplog.text


def test_shoes_with_zero_km_are_returned(monkeypatch):
    shoes = [{"id": "g1", "name": "New Shoe", "distance": 0}, {"id": "g2", "name": "Old", "distance": 512345}]
    monkeypatch.setattr(sync_strava.requests, "get", lambda *a, **k: _Resp(200, {"shoes": shoes}))
    assert sync_strava.fetch_all_athlete_shoes("tok") == [("g1", "New Shoe", 0.0), ("g2", "Old", 512.35)]
