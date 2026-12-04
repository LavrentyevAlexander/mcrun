"""Tests for HR zone resolution in api/_zones.py."""
from _zones import DEFAULT_BOUNDS, bounds_from_lthr, parse_garmin_zones, resolve_zones


def _entry(sport, floors, method="LACTATE_THRESHOLD"):
    e = {"sport": sport, "trainingMethod": method}
    e.update({f"zone{i + 1}Floor": f for i, f in enumerate(floors)})
    return e


def test_parse_prefers_running_zones_over_default():
    raw = [_entry("DEFAULT", [100, 120, 140, 160, 180]), _entry("RUNNING", [110, 146, 155, 163, 172])]
    assert parse_garmin_zones(raw) == {"bounds": [146, 155, 163, 172], "sport": "RUNNING", "method": "LACTATE_THRESHOLD"}


def test_parse_falls_back_to_default_sport():
    raw = [_entry("DEFAULT", [100, 120, 140, 160, 180]), _entry("CYCLING", [90, 110, 130, 150, 170])]
    assert parse_garmin_zones(raw)["bounds"] == [120, 140, 160, 180]


def test_parse_rejects_missing_or_non_increasing_floors():
    assert parse_garmin_zones([{"sport": "RUNNING", "zone2Floor": 140}]) is None
    assert parse_garmin_zones([_entry("RUNNING", [100, 150, 140, 160, 180])]) is None
    assert parse_garmin_zones(None) is None
    assert parse_garmin_zones({"error": "x"}) is None


def test_bounds_from_lthr():
    assert bounds_from_lthr(172) == [146, 155, 163, 172]
    assert bounds_from_lthr(None) is None
    assert bounds_from_lthr("n/a") is None


def test_resolve_order_garmin_then_lthr_then_default():
    garmin = {"bounds": [140, 150, 160, 170]}
    assert resolve_zones(garmin, 172) == {"source": "garmin", "bounds": [140, 150, 160, 170], "lthr": 172}
    assert resolve_zones(None, 172) == {"source": "lthr", "bounds": [146, 155, 163, 172], "lthr": 172}
    assert resolve_zones({"bounds": "junk"}, None) == {"source": "default", "bounds": DEFAULT_BOUNDS, "lthr": None}


# ── Athlete's own zones (athlete_zones) ─────────────────────────────────────
import pytest

from _zones import validate_custom_zones, zones_payload

TP = {
    "source": "TrainingPeaks", "lthr": 173,
    "hr_bounds": [140, 157, 171, 183],
    "hr_labels": ["Recovery", "Endurance", "Steady state", "Tempo", "Interval"],
    "threshold_pace_sec": 293, "pace_bounds": [402, 362, 310, 293, 284, 263],
    "pace_labels": ["Z1", "Z2", "Z3", "Z4", "Z5a", "Z5b", "Z5c"],
    "threshold_power_w": 342, "power_bounds": [191, 260, 311, 362, 414],
    "power_labels": None,
}


def test_custom_zones_win_over_garmin():
    z = resolve_zones({"bounds": [115, 134, 153, 172]}, 172, TP)
    assert z["source"] == "custom"
    assert z["bounds"] == [140, 157, 171, 183]
    assert z["lthr"] == 173 and z["origin"] == "TrainingPeaks"
    assert z["labels"][1] == "Endurance"


def test_invalid_custom_zones_fall_back_to_garmin():
    z = resolve_zones({"bounds": [115, 134, 153, 172]}, 172, {"hr_bounds": [150, 140, 160, 170]})
    assert z["source"] == "garmin"


def test_validate_accepts_trainingpeaks_zones():
    assert validate_custom_zones(TP) == TP


def test_validate_hr_only_clears_pace_and_power():
    z = validate_custom_zones({"hr_bounds": [140, 157, 171, 183]})
    assert z["pace_bounds"] is None and z["power_bounds"] is None and z["hr_labels"] is None


@pytest.mark.parametrize("patch", [
    {"hr_bounds": [140, 157, 171]},
    {"hr_bounds": [140, 157, 157, 183]},
    {"pace_bounds": [263, 284, 293, 310, 362, 402]},  # must be slowest first
    {"pace_bounds": [402, 362, 310]},
    {"power_bounds": [414, 362, 311, 260, 191]},
    {"lthr": 400},
    {"lthr": True},
    {"hr_labels": ["a", "b"]},
])
def test_validate_rejects_bad_input(patch):
    with pytest.raises(ValueError):
        validate_custom_zones({**TP, **patch})


def test_zones_payload():
    assert zones_payload(None) is None
    p = zones_payload({**TP, "updated_at": None})
    assert p["pace_bounds"] == TP["pace_bounds"] and p["threshold_power_w"] == 342
    assert p["power_labels"] is None
