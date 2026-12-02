"""Heart-rate zone boundaries from Garmin.

Not a deployed endpoint (underscore prefix) — used by sync_garmin.py (parse +
store) and stats.py (resolve for the Runs tab).

Zones are expressed as four exclusive upper bounds [Z1, Z2, Z3, Z4]; Z5 is
everything at or above the last one. The client applies them to per-bpm HR
histograms, so changing zones never needs a Strava re-fetch.
"""

# Fallback when Garmin has neither custom zones nor a lactate threshold.
# Must match HR_ZONES in src/constants.tsx.
DEFAULT_BOUNDS = [130, 148, 162, 174]

# Friel's running zones as % of lactate-threshold HR, collapsed to five:
# Z1 < 85%, Z2 85–89%, Z3 90–94%, Z4 95–99%, Z5 ≥ 100%.
LTHR_PCTS = [0.85, 0.90, 0.95, 1.00]

_SPORT_PREFERENCE = ("RUNNING", "DEFAULT")


def _valid(bounds) -> bool:
    return (
        isinstance(bounds, list) and len(bounds) == 4
        and all(isinstance(b, int) and 60 <= b <= 230 for b in bounds)
        and all(a < b for a, b in zip(bounds, bounds[1:]))
    )


def parse_garmin_zones(raw) -> dict | None:
    """Garmin /biometric-service/heartRateZones → {"bounds", "sport", "method"}.

    The response is a list of per-sport entries with zone1Floor..zone5Floor;
    the running entry wins over the default one. Z1's upper bound is zone 2's
    floor, and so on.
    """
    entries = raw if isinstance(raw, list) else [raw] if isinstance(raw, dict) else []
    by_sport = {str(e.get("sport") or "DEFAULT").upper(): e for e in entries if isinstance(e, dict)}
    for sport in _SPORT_PREFERENCE:
        e = by_sport.get(sport)
        if not e:
            continue
        try:
            bounds = [int(round(float(e[f"zone{i}Floor"]))) for i in range(2, 6)]
        except (KeyError, TypeError, ValueError):
            continue
        if _valid(bounds):
            return {"bounds": bounds, "sport": sport, "method": e.get("trainingMethod")}
    return None


def bounds_from_lthr(lthr) -> list[int] | None:
    try:
        lthr = float(lthr)
    except (TypeError, ValueError):
        return None
    bounds = [int(round(lthr * p)) for p in LTHR_PCTS]
    return bounds if _valid(bounds) else None


def resolve_zones(stored: dict | None, lt_hr) -> dict:
    """Zones for the client: Garmin custom zones → LTHR-derived → defaults."""
    if isinstance(stored, dict) and _valid(stored.get("bounds")):
        return {"source": "garmin", "bounds": stored["bounds"], "lthr": lt_hr}
    lthr_bounds = bounds_from_lthr(lt_hr)
    if lthr_bounds:
        return {"source": "lthr", "bounds": lthr_bounds, "lthr": lt_hr}
    return {"source": "default", "bounds": DEFAULT_BOUNDS, "lthr": None}
