"""Air temperature at mid-run from open-meteo (no API key), for pace vs. temperature.

Not a deployed endpoint (underscore prefix) — called at the end of
sync_strava.sync_strava(). Each sync fills a small batch of runs (newest first)
under a time budget; runs without a start location (treadmill, manual entries)
are marked as done with no temperature.

Older runs come from the ERA5 archive, which lags a few days behind; recent runs
come from the forecast API, which also serves the recent past. A run whose hour
isn't available yet stays pending and is retried on the next sync.
"""
import logging
import time
from datetime import date, datetime, timedelta

import requests

ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
# The archive is complete up to ~5 days ago; use the forecast API (past days) after that.
ARCHIVE_LAG_DAYS = 6
# Runs this old that still have no temperature are given up on.
GIVE_UP_DAYS = 14


def mid_run_hour(start_local: datetime, moving_sec: int | None) -> datetime:
    """Local hour (truncated) at the middle of the run."""
    mid = start_local + timedelta(seconds=(moving_sec or 0) / 2)
    return mid.replace(minute=0, second=0, microsecond=0)


def pick_temperature(payload: dict, hour: datetime) -> float | None:
    """temperature_2m for `hour` (local wall time) from an open-meteo hourly payload."""
    hourly = (payload or {}).get("hourly") or {}
    times = hourly.get("time") or []
    temps = hourly.get("temperature_2m") or []
    key = hour.strftime("%Y-%m-%dT%H:00")
    for t, v in zip(times, temps):
        if t == key:
            return None if v is None else round(float(v), 1)
    return None


def fetch_temperature(lat: float, lng: float, start_local: datetime, moving_sec: int | None,
                      today: date | None = None) -> float | None:
    hour = mid_run_hour(start_local, moving_sec)
    today = today or date.today()
    day = hour.date().isoformat()
    url = ARCHIVE_URL if (today - hour.date()).days >= ARCHIVE_LAG_DAYS else FORECAST_URL
    resp = requests.get(
        url,
        params={
            "latitude": round(lat, 3), "longitude": round(lng, 3),
            "start_date": day, "end_date": day,
            "hourly": "temperature_2m", "timezone": "auto",
        },
        timeout=30,
    )
    resp.raise_for_status()
    return pick_temperature(resp.json(), hour)


def sync_weather(conn, budget_sec: float = 5.0, limit: int = 25) -> int:
    """Fill temp_c for runs not looked up yet. Returns how many rows were settled."""
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, start_lat, start_lng, start_local, moving_sec FROM activities
            WHERE weather_fetched_at IS NULL AND start_local IS NOT NULL
            ORDER BY start_local DESC
            LIMIT %s
            """,
            (limit,),
        )
        pending = cur.fetchall()

    started = time.monotonic()
    done = 0
    for act_id, lat, lng, start_local, moving_sec in pending:
        if time.monotonic() - started > budget_sec:
            break
        temp = None
        if lat is not None and lng is not None:
            try:
                temp = fetch_temperature(lat, lng, start_local, moving_sec)
            except requests.RequestException as e:
                logging.warning("Weather lookup failed for activity %s: %s", act_id, e)
                if getattr(e, "response", None) is not None and e.response.status_code == 429:
                    break
                continue
            # Not in the data yet (archive lag) — retry next sync, unless it's old.
            if temp is None and (date.today() - start_local.date()).days < GIVE_UP_DAYS:
                continue
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE activities SET temp_c = %s, weather_fetched_at = NOW() WHERE id = %s",
                (temp, act_id),
            )
        conn.commit()
        done += 1
    return done
