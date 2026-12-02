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
