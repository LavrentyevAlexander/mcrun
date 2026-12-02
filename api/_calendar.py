"""Planned-workout helpers for the Garmin calendar sync.

Not a deployed endpoint (underscore prefix) — used by sync_garmin.py.

Garmin drops a scheduled workout from the calendar feed once it has been
completed, so past rows are never deleted here: they are the only record of
what was planned and let the calendar show plan vs. actual.
"""
import calendar
from datetime import date, datetime, timedelta, timezone

try:
    from zoneinfo import ZoneInfo
    LOCAL_TZ = ZoneInfo("Europe/Podgorica")
except Exception:  # tzdata missing on the host — fall back to UTC
    LOCAL_TZ = timezone.utc


def local_today() -> date:
    return datetime.now(LOCAL_TZ).date()


def months_to_fetch(today: date) -> list[tuple[int, int]]:
    """(year, month 1-12) for the current and next month."""
    nxt = today.replace(day=28) + timedelta(days=4)
    return [(today.year, today.month), (nxt.year, nxt.month)]


def month_bounds(year: int, month: int) -> tuple[str, str]:
    last = calendar.monthrange(year, month)[1]
    return date(year, month, 1).isoformat(), date(year, month, last).isoformat()


def normalize_sport(key: str | None) -> str:
    """Map a Garmin sport/activity type key to running/strength/cycling/swimming/other.

    "" means Garmin didn't say — the client then guesses from the workout name.
    """
    k = (key or "").strip().lower()
    if not k:
        return ""
    if "run" in k:  # running, trail_running, treadmill_running, track_running
        return "running"
    if "strength" in k or "hiit" in k:
        return "strength"
    if "cycl" in k or "bik" in k or "ride" in k:
        return "cycling"
    if "swim" in k:
        return "swimming"
    return "other"


def item_sport(item: dict) -> str:
    """Sport of a calendar item, from whichever field Garmin filled in."""
    for field in ("sportTypeKey", "activityTypeKey", "sportType", "activityType", "workoutType"):
        v = item.get(field)
        if isinstance(v, dict):
            v = v.get("sportTypeKey") or v.get("typeKey") or v.get("key")
        sport = normalize_sport(v if isinstance(v, str) else None)
        if sport:
            return sport
    return ""


def parse_calendar_items(raw: dict | None, today_str: str) -> list[tuple]:
    """Planned workouts dated today or later, as
    (garmin_id, date, name, activity_type, distance_km, duration_sec)."""
    out = []
    for item in (raw or {}).get("calendarItems") or []:
        if item.get("itemType") != "workout":
            continue
        item_date = (item.get("date") or "")[:10]
        if not item_date or item_date < today_str:
            continue
        item_id = item.get("id")
        if not item_id:
            continue
        out.append((
            int(item_id),
            item_date,
            item.get("title") or item.get("workoutName") or "",
            item_sport(item),
            round(float(item.get("distance") or 0) / 1000, 2),
            int(item.get("duration") or 0),
        ))
    return out


def save_planned(conn, fetched: dict[tuple[int, int], list[tuple]], today_str: str) -> int:
    """Upsert planned workouts and prune future ones Garmin no longer lists.

    `fetched` maps each successfully fetched (year, month) to its items. Only
    those months are pruned, and only strictly after today — today's workout
    may have vanished from the feed because it was just completed.
    """
    synced = 0
    with conn.cursor() as cur:
        for (year, month), items in fetched.items():
            for item_id, d, name, act_type, dist_km, dur_sec in items:
                cur.execute(
                    """
                    INSERT INTO garmin_activities
                        (garmin_id, date, name, activity_type,
                         distance_km, duration_sec, synced_at)
                    VALUES (%s, %s, %s, %s, %s, %s, NOW())
                    ON CONFLICT (garmin_id) DO UPDATE SET
                        date          = EXCLUDED.date,
                        name          = EXCLUDED.name,
                        activity_type = EXCLUDED.activity_type,
                        distance_km   = EXCLUDED.distance_km,
                        duration_sec  = EXCLUDED.duration_sec,
                        synced_at     = EXCLUDED.synced_at
                    """,
                    (item_id, d, name, act_type, dist_km, dur_sec),
                )
                synced += 1
            start, end = month_bounds(year, month)
            cur.execute(
                """
                DELETE FROM garmin_activities
                WHERE date > %s AND date BETWEEN %s AND %s
                  AND NOT (garmin_id = ANY(%s::bigint[]))
                """,
                (today_str, start, end, [i[0] for i in items]),
            )
    conn.commit()
    return synced
