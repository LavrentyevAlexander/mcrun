import logging
import math
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))

from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [sync_strava] %(levelname)s %(message)s",
    datefmt="%Y-%m-%dT%H:%M:%SZ",
)

import psycopg2.extras
import requests

from _db import get_conn, send_error, send_json, verify_token


_CTL_TAU = 42.0  # days — Chronic Training Load (fitness) time constant
_ATL_TAU = 7.0   # days — Acute Training Load (fatigue) time constant


def _fetch_all_strava_efforts(token: str) -> list[tuple[str, float]]:
    """Fetch (date, suffer_score) for ALL Strava activities, oldest first."""
    all_efforts = []
    page = 1
    while True:
        resp = requests.get(
            "https://www.strava.com/api/v3/athlete/activities",
            headers={"Authorization": f"Bearer {token}"},
            params={"per_page": 200, "page": page},
            timeout=30,
        )
        resp.raise_for_status()
        batch = resp.json()
        if not batch:
            break
        for act in batch:
            score = act.get("suffer_score")
            if score:
                all_efforts.append((act["start_date_local"][:10], float(score)))
        page += 1
    all_efforts.sort(key=lambda x: x[0])
    return all_efforts


def _load_series(efforts: list[tuple[str, float]]) -> dict[str, tuple[float, float, float]]:
    """Daily CTL/ATL from (date, effort) pairs.

    Returns {date: (ctl, ctl_delta, atl)} for every date that has an effort,
    with values *after* all of that day's efforts. Both loads are exponentially
    weighted averages: decay by exp(-gap/tau) across rest days, then add
    effort·(1 - exp(-1/tau)).
    """
    k_ctl = 1 - math.exp(-1 / _CTL_TAU)
    k_atl = 1 - math.exp(-1 / _ATL_TAU)
    by_date: dict[str, float] = {}
    for d, e in efforts:
        by_date[d] = by_date.get(d, 0.0) + (e or 0.0)

    ctl = atl = 0.0
    prev = None
    out = {}
    for d in sorted(by_date):
        dt = datetime.strptime(d, "%Y-%m-%d")
        if prev is not None:
            gap = (dt - prev).days
            if gap > 0:
                ctl *= math.exp(-gap / _CTL_TAU)
                atl *= math.exp(-gap / _ATL_TAU)
        ctl_before = ctl
        ctl += by_date[d] * k_ctl
        atl += by_date[d] * k_atl
        out[d] = (round(ctl, 1), round(ctl - ctl_before, 1), round(atl, 1))
        prev = dt
    return out


def _recompute_fitness(conn):
    """Recompute CTL (fitness), its per-activity delta and ATL (fatigue).

    Fetches the full Strava activity history (all sports, not only the runs we
    store) to build an accurate baseline, then applies the scores to activities
    stored in our DB.
    """
    try:
        token = get_access_token()
        all_efforts = _fetch_all_strava_efforts(token)
    except Exception as e:
        logging.warning("Strava history fetch failed, computing load from DB efforts only: %s", e)
        all_efforts = []

    with conn.cursor() as cur:
        cur.execute("SELECT id, date::text, relative_effort FROM activities ORDER BY date ASC, id ASC")
        db_rows = cur.fetchall()

    # DB activities missing from the Strava history (edge case) still contribute.
    strava_dates = {d for d, _ in all_efforts}
    efforts = list(all_efforts) + [
        (d, float(effort or 0)) for _id, d, effort in db_rows if d not in strava_dates
    ]
    series = _load_series(efforts)

    updates = [(*series[d][:2], series[d][2], act_id) for act_id, d, _e in db_rows if d in series]
    with conn.cursor() as cur:
        cur.executemany(
            "UPDATE activities SET fitness_score = %s, fitness_delta = %s, atl_score = %s WHERE id = %s",
            updates,
        )
    conn.commit()


CLIENT_ID = os.environ.get("CLIENT_ID")
CLIENT_SECRET = os.environ.get("CLIENT_SECRET")
REFRESH_TOKEN = os.environ.get("REFRESH_TOKEN")


def get_access_token():
    resp = requests.post(
        "https://www.strava.com/oauth/token",
        data={
            "client_id": CLIENT_ID,
            "client_secret": CLIENT_SECRET,
            "grant_type": "refresh_token",
            "refresh_token": REFRESH_TOKEN,
        },
        timeout=30,
    )
    resp.raise_for_status()
    return resp.json()["access_token"]


def fetch_all_activities(token, after_timestamp=0):
    headers = {"Authorization": f"Bearer {token}"}
    activities = []
    page = 1
    while True:
        resp = requests.get(
            "https://www.strava.com/api/v3/athlete/activities",
            headers=headers,
            params={"after": after_timestamp, "per_page": 100, "page": page},
            timeout=30,
        )
        resp.raise_for_status()
        data = resp.json()
        if not data:
            break
        activities.extend(data)
        page += 1
    return activities


def fetch_gear(token, gear_id):
    resp = requests.get(
        f"https://www.strava.com/api/v3/gear/{gear_id}",
        headers={"Authorization": f"Bearer {token}"},
        timeout=30,
    )
    if resp.status_code == 200:
        d = resp.json()
        return d.get("name", gear_id), round(d.get("distance", 0) / 1000, 2)
    return gear_id, 0.0


def fetch_all_athlete_shoes(token):
    """Returns list of (strava_id, name, total_km) for all shoes from athlete profile."""
    resp = requests.get(
        "https://www.strava.com/api/v3/athlete",
        headers={"Authorization": f"Bearer {token}"},
        timeout=30,
    )
    if resp.status_code != 200:
        logging.warning("Strava athlete profile fetch failed: HTTP %s", resp.status_code)
        return []
    data = resp.json()
    if "shoes" not in data:
        # Summary profile: the token lacks the profile:read_all scope, so only
        # shoes used in a synced run reach the gear table (via fetch_gear).
        logging.warning("Strava athlete profile has no shoe list — token needs the profile:read_all scope")
        return []
    shoes = data["shoes"]
    return [
        (s["id"], s.get("name", s["id"]), round(s.get("distance", 0) / 1000, 2))
        for s in shoes
    ]


def upsert_gear(cur, strava_id: str, name: str, total_km: float) -> int:
    """Insert/update a Strava shoe; returns gear.id.

    A shoe Strava reports for the first time adopts a manually added row
    (strava_id NULL) with the same name — case and spacing ignored — so the
    photo and km limit set in the app survive and no duplicate appears.
    """
    cur.execute(
        """
        UPDATE gear SET strava_id = %s
        WHERE id = (
            SELECT id FROM gear
            WHERE strava_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM gear WHERE strava_id = %s)
              AND lower(regexp_replace(btrim(name), '\\s+', ' ', 'g'))
                  = lower(regexp_replace(btrim(%s), '\\s+', ' ', 'g'))
            ORDER BY id
            LIMIT 1
        )
        """,
        (strava_id, strava_id, name),
    )
    cur.execute(
        """
        INSERT INTO gear (strava_id, name, total_km, synced_at)
        VALUES (%s, %s, %s, NOW())
        ON CONFLICT (strava_id) DO UPDATE
            SET name      = EXCLUDED.name,
                total_km  = EXCLUDED.total_km,
                synced_at = EXCLUDED.synced_at
        RETURNING id
        """,
        (strava_id, name, total_km),
    )
    row = cur.fetchone()
    return row["id"] if isinstance(row, dict) else row[0]


# A full resync deletes stored runs Strava no longer returns. If Strava hands
# back far fewer runs than we hold, something is off (API hiccup, wrong
# account) — keep the rows rather than wipe the history.
FULL_RESYNC_MIN_SHARE = 0.5


def _is_stored_run(act: dict) -> bool:
    """Runs the sync stores: type Run with shoes set (same rule as the upsert loop)."""
    return act.get("type") == "Run" and bool(act.get("gear_id"))


def stale_activity_ids(stored_ids, fetched_ids) -> list[int]:
    """Stored Strava ids missing from a full fetch (deleted in Strava, no longer a
    run, or shoes removed). Empty when the fetch looks incomplete."""
    stored, fetched = set(stored_ids), set(fetched_ids)
    if stored and len(fetched) < len(stored) * FULL_RESYNC_MIN_SHARE:
        raise RuntimeError(
            f"Full resync aborted: Strava returned {len(fetched)} runs, database has {len(stored)}"
        )
    return sorted(stored - fetched)


def run_extras(act: dict) -> tuple:
    """(start_local, avg_cadence spm, start_lat, start_lng) from a Strava summary
    activity. Strava's run cadence counts one foot, so it's doubled."""
    start = act.get("start_date_local") or ""
    start_local = start[:19].replace("T", " ") if len(start) >= 19 else None
    cad = act.get("average_cadence")
    latlng = act.get("start_latlng") or []
    lat, lng = (latlng[0], latlng[1]) if len(latlng) == 2 else (None, None)
    return start_local, round(cad * 2, 1) if cad else None, lat, lng


def sync_strava(full: bool = False) -> dict:
    """Core sync logic — called from HTTP handler and cron.

    Default: incremental — only activities from 3 days before the newest stored
    run. ``full=True`` re-reads the whole Strava history so edits to older runs
    (name, shoes, distance) arrive, deletes runs Strava no longer has, and
    always recomputes training load."""
    started_at = datetime.now(timezone.utc)
    try:
        token = get_access_token()

        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT MAX(date), COUNT(*) FROM activities")
                row = cur.fetchone()

        latest_date = row[0]
        count_before = row[1]
        if full:
            after_ts = 0
        elif latest_date:
            cutoff = latest_date - timedelta(days=3)
            after_ts = int(datetime.combine(cutoff, datetime.min.time()).timestamp())
        else:
            after_ts = 0

        activities = fetch_all_activities(token, after_timestamp=after_ts)
        athlete_shoes = fetch_all_athlete_shoes(token)
        activity_gear_ids = {
            a["gear_id"]
            for a in activities
            if a.get("gear_id") and not a["gear_id"].startswith("b")
        }

        with get_conn() as conn:
            with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                gear_db_ids = {}
                for gid, name, total_km in athlete_shoes:
                    gear_db_ids[gid] = upsert_gear(cur, gid, name, total_km)

                for gid in activity_gear_ids - {s[0] for s in athlete_shoes}:
                    name, total_km = fetch_gear(token, gid)
                    gear_db_ids[gid] = upsert_gear(cur, gid, name, total_km)

                removed = 0
                if full:
                    cur.execute("SELECT strava_id FROM activities WHERE strava_id IS NOT NULL")
                    stale = stale_activity_ids(
                        [r["strava_id"] for r in cur.fetchall()],
                        [a["id"] for a in activities if _is_stored_run(a)],
                    )
                    if stale:
                        cur.execute("DELETE FROM activities WHERE strava_id = ANY(%s)", (stale,))
                        removed = cur.rowcount
                        logging.info("Full resync: removed %d runs no longer in Strava", removed)

                synced = 0
                for act in activities:
                    if not _is_stored_run(act):
                        continue
                    gear_id = act["gear_id"]
                    cur.execute(
                        """
                        INSERT INTO activities (
                            strava_id, date, name, distance_km, elapsed_sec, moving_sec,
                            avg_hr, elevation_m, relative_effort, gear_id,
                            start_local, avg_cadence, start_lat, start_lng, synced_at
                        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW())
                        ON CONFLICT (strava_id) DO UPDATE SET
                            date            = EXCLUDED.date,
                            name            = EXCLUDED.name,
                            distance_km     = EXCLUDED.distance_km,
                            elapsed_sec     = EXCLUDED.elapsed_sec,
                            moving_sec      = EXCLUDED.moving_sec,
                            avg_hr          = EXCLUDED.avg_hr,
                            elevation_m     = EXCLUDED.elevation_m,
                            relative_effort = EXCLUDED.relative_effort,
                            gear_id         = EXCLUDED.gear_id,
                            start_local     = EXCLUDED.start_local,
                            avg_cadence     = EXCLUDED.avg_cadence,
                            start_lat       = EXCLUDED.start_lat,
                            start_lng       = EXCLUDED.start_lng,
                            -- a moved start time/place needs a new weather lookup
                            weather_fetched_at = CASE
                                WHEN activities.start_local IS DISTINCT FROM EXCLUDED.start_local
                                  OR activities.start_lat IS DISTINCT FROM EXCLUDED.start_lat
                                THEN NULL ELSE activities.weather_fetched_at END,
                            synced_at       = EXCLUDED.synced_at
                        """,
                        (
                            act["id"],
                            act["start_date_local"][:10],
                            act["name"],
                            round(act["distance"] / 1000, 3),
                            act["elapsed_time"],
                            act["moving_time"],
                            round(act["average_heartrate"]) if act.get("average_heartrate") else None,
                            act.get("total_elevation_gain"),
                            act.get("suffer_score"),
                            gear_db_ids.get(gear_id),
                            *run_extras(act),
                        ),
                    )
                    synced += 1

                cur.execute(
                    """
                    INSERT INTO sync_log (source, status, records_synced, started_at, finished_at)
                    VALUES ('strava', 'success', %s, %s, NOW())
                    """,
                    (synced, started_at),
                )

                # Decide whether a fitness recompute is worthwhile: only when the
                # activity set actually grew, or some rows still lack a score.
                # (cur is a RealDictCursor here — read by alias, not position.)
                cur.execute(
                    "SELECT COUNT(*) AS total, "
                    "COUNT(*) FILTER (WHERE fitness_score IS NULL OR atl_score IS NULL) AS missing "
                    "FROM activities"
                )
                counts = cur.fetchone()
                count_after = counts["total"]
                missing_scores = counts["missing"]
            conn.commit()

        needs_recompute = full or count_after != count_before or missing_scores > 0

        # ── Recompute fitness scores (CTL) ───────────────────────────
        # Runs in a separate connection/transaction so a failure here
        # doesn't roll back the already-committed activity upserts.
        # Skipped when nothing new arrived — avoids re-fetching the full
        # Strava history on every (often no-op) hourly cron run.
        if needs_recompute:
            try:
                with get_conn() as fitness_conn:
                    _recompute_fitness(fitness_conn)
            except Exception as fit_err:
                logging.warning("Fitness recompute failed (activities saved): %s", fit_err)
        else:
            logging.info("Strava sync: no new activities, skipping fitness recompute")

        # ── Stream analysis (HR time-in-zone, GAP) ────────────────────
        # Non-critical, rate-limited backfill: a small batch per run.
        streams_done = 0
        try:
            from _streams import sync_streams
            with get_conn() as streams_conn:
                streams_done = sync_streams(streams_conn, token)
        except Exception as streams_err:
            logging.warning("Streams analysis failed (activities saved): %s", streams_err)

        # ── Air temperature per run (open-meteo) ─────────────────────
        weather_done = 0
        try:
            from _weather import sync_weather
            with get_conn() as weather_conn:
                weather_done = sync_weather(weather_conn)
        except Exception as weather_err:
            logging.warning("Weather lookup failed (activities saved): %s", weather_err)

        logging.info("Strava sync complete (%s): %d activities, %d removed, %d streams analysed, %d temperatures",
                     "full" if full else "incremental", synced, removed, streams_done, weather_done)
        return {"synced": synced, "removed": removed, "full": full, "streams": streams_done,
                "weather": weather_done}

    except Exception as e:
        try:
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        INSERT INTO sync_log (source, status, error_detail, started_at, finished_at)
                        VALUES ('strava', 'error', %s, %s, NOW())
                        """,
                        (str(e), started_at),
                    )
                conn.commit()
        except Exception:
            pass
        raise


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            verify_token(self.headers)
            full = parse_qs(urlparse(self.path).query).get("full", ["0"])[0] in ("1", "true")
            result = sync_strava(full=full)
            send_json(self, 200, result)
        except PermissionError as e:
            send_json(self, 401, {"error": str(e)})
        except Exception as e:
            send_error(self, e)
