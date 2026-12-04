"""Training zones: heart rate (Garmin or the athlete's own), pace and power.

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


def resolve_zones(stored: dict | None, lt_hr, custom: dict | None = None) -> dict:
    """HR zones for the client: athlete's own (athlete_zones) → Garmin custom
    zones → LTHR-derived → defaults."""
    if isinstance(custom, dict) and _valid(custom.get("hr_bounds")):
        out = {"source": "custom", "bounds": custom["hr_bounds"],
               "lthr": custom.get("lthr") or lt_hr, "origin": custom.get("source")}
        if _labels_ok(custom.get("hr_labels"), 5):
            out["labels"] = custom["hr_labels"]
        return out
    if isinstance(stored, dict) and _valid(stored.get("bounds")):
        return {"source": "garmin", "bounds": stored["bounds"], "lthr": lt_hr}
    lthr_bounds = bounds_from_lthr(lt_hr)
    if lthr_bounds:
        return {"source": "lthr", "bounds": lthr_bounds, "lthr": lt_hr}
    return {"source": "default", "bounds": DEFAULT_BOUNDS, "lthr": None}


# ── Athlete's own zones (athlete_zones, e.g. from TrainingPeaks) ─────────────

ZONE_COUNTS = {"hr": 5, "pace": 7, "power": 6}


def _labels_ok(labels, n: int) -> bool:
    return (isinstance(labels, list) and len(labels) == n
            and all(isinstance(x, str) and 0 < len(x.strip()) <= 24 for x in labels))


def _int_list(v):
    if not isinstance(v, list) or not all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in v):
        return None
    return [int(round(x)) for x in v]


def _monotonic(xs, ascending: bool) -> bool:
    return all((a < b) if ascending else (a > b) for a, b in zip(xs, xs[1:]))


def _opt_int(v, lo, hi, name):
    if v is None:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not lo <= v <= hi:
        raise ValueError(f"'{name}' must be a number between {lo} and {hi}")
    return int(round(v))


def validate_custom_zones(payload) -> dict:
    """Body of PUT /api/garmin_metrics?zones=1 → row for athlete_zones.

    Raises ValueError with a user-facing message on bad input. HR zones are
    required; pace and power zones are optional (null clears them).
    """
    if not isinstance(payload, dict):
        raise ValueError("Expected a JSON object")
    out = {
        "source": (str(payload.get("source") or "").strip()[:40] or None),
        "lthr": _opt_int(payload.get("lthr"), 60, 230, "lthr"),
        "threshold_pace_sec": _opt_int(payload.get("threshold_pace_sec"), 120, 900, "threshold_pace_sec"),
        "threshold_power_w": _opt_int(payload.get("threshold_power_w"), 50, 1000, "threshold_power_w"),
    }
    hr = _int_list(payload.get("hr_bounds"))
    if not hr or not _valid(hr):
        raise ValueError("'hr_bounds' must be 4 increasing heart rates between 60 and 230")
    out["hr_bounds"] = hr

    pace = payload.get("pace_bounds")
    if pace is not None:
        pace = _int_list(pace)
        if not pace or len(pace) != ZONE_COUNTS["pace"] - 1 or not _monotonic(pace, False) \
                or not all(120 <= p <= 900 for p in pace):
            raise ValueError("'pace_bounds' must be 6 paces in sec/km, slowest first (2:00–15:00)")
    out["pace_bounds"] = pace

    power = payload.get("power_bounds")
    if power is not None:
        power = _int_list(power)
        if not power or len(power) != ZONE_COUNTS["power"] - 1 or not _monotonic(power, True) \
                or not all(1 <= w <= 2000 for w in power):
            raise ValueError("'power_bounds' must be 5 increasing wattages")
    out["power_bounds"] = power

    for kind, n in ZONE_COUNTS.items():
        labels = payload.get(f"{kind}_labels")
        if labels is not None and not _labels_ok(labels, n):
            raise ValueError(f"'{kind}_labels' must be {n} names of up to 24 characters")
        out[f"{kind}_labels"] = [x.strip() for x in labels] if labels else None
    return out


def zones_payload(custom: dict | None) -> dict | None:
    """athlete_zones row → `zones` in /api/stats (pace and power reference)."""
    if not isinstance(custom, dict):
        return None
    def labels(kind):
        v = custom.get(f"{kind}_labels")
        return v if _labels_ok(v, ZONE_COUNTS[kind]) else None
    return {
        "source": custom.get("source"),
        "lthr": custom.get("lthr"),
        "threshold_pace_sec": custom.get("threshold_pace_sec"),
        "pace_bounds": custom.get("pace_bounds"),
        "pace_labels": labels("pace"),
        "threshold_power_w": custom.get("threshold_power_w"),
        "power_bounds": custom.get("power_bounds"),
        "power_labels": labels("power"),
        "updated_at": custom["updated_at"].isoformat() if hasattr(custom.get("updated_at"), "isoformat") else custom.get("updated_at"),
    }
