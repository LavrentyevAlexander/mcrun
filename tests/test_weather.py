"""Tests for api/_weather.py (open-meteo temperature at mid-run)."""
from datetime import date, datetime

import pytest

import _weather
from _weather import mid_run_hour, pick_temperature


def test_mid_run_hour_truncates_to_the_hour():
    assert mid_run_hour(datetime(2026, 7, 1, 6, 40), 3600) == datetime(2026, 7, 1, 7, 0)
    assert mid_run_hour(datetime(2026, 7, 1, 6, 40), None) == datetime(2026, 7, 1, 6, 0)


def test_pick_temperature_matches_local_hour():
    payload = {"hourly": {"time": ["2026-07-01T06:00", "2026-07-01T07:00"], "temperature_2m": [21.04, 23.6]}}
    assert pick_temperature(payload, datetime(2026, 7, 1, 7)) == 23.6
    assert pick_temperature(payload, datetime(2026, 7, 1, 9)) is None
    assert pick_temperature({}, datetime(2026, 7, 1, 7)) is None


class _Resp:
    def __init__(self, payload):
        self._p = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self._p


@pytest.mark.parametrize("today,expected", [(date(2026, 7, 20), _weather.ARCHIVE_URL),
                                            (date(2026, 7, 3), _weather.FORECAST_URL)])
def test_archive_for_old_runs_forecast_for_recent(monkeypatch, today, expected):
    seen = {}

    def fake_get(url, params, timeout):
        seen["url"], seen["params"] = url, params
        return _Resp({"hourly": {"time": ["2026-07-01T07:00"], "temperature_2m": [18]}})

    monkeypatch.setattr(_weather.requests, "get", fake_get)
    t = _weather.fetch_temperature(42.43, 19.26, datetime(2026, 7, 1, 6, 40), 3600, today=today)
    assert t == 18 and seen["url"] == expected
    assert seen["params"]["start_date"] == "2026-07-01" and seen["params"]["timezone"] == "auto"
