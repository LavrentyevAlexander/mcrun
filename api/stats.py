import csv
import hashlib
import io
import os
import sys
sys.path.insert(0, os.path.dirname(__file__))

from datetime import datetime
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

import psycopg2.extras

from _db import get_conn, send_error, send_json, verify_read_token
from _zones import resolve_zones, zones_payload


def format_pace(moving_sec, distance_km):
    if not distance_km or not moving_sec:
        return None
    pace_sec = moving_sec / distance_km
    return f"{int(pace_sec // 60)}:{int(pace_sec % 60):02d}"


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            query = parse_qs(urlparse(self.path).query)
            after_date = query.get("after_date", [None])[0]
            if after_date is None:
                after_date = f"{datetime.now().year}-01-01"
            fmt = query.get("format", [None])[0]
            # Per-bpm HR histograms are only needed by the Runs tab — opt-in to keep
            # the all-time payload small.
            with_hr = query.get("hr", ["0"])[0] == "1"

            # CSV export requires auth (Google sign-in or the read-only token)
            if fmt == "csv":
                try:
                    verify_read_token(self.headers)
                except PermissionError as e:
                    return send_json(self, 401, {"error": str(e)})

            with get_conn(readonly=True) as conn:
                with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                    # Compute ETag from the latest sync / stream-analysis timestamps so
                    # the response is considered fresh until either changes.
                    cur.execute(
                        "SELECT MAX(synced_at) AS synced, MAX(streams_fetched_at) AS streams, "
                        "MAX(weather_fetched_at) AS weather FROM activities"
                    )
                    latest = cur.fetchone()
                    # Past race days for public run classification (Gear "race").
                    # Date + name only: results, places and location stay behind
                    # auth in /api/competitions, and so do future races (where the
                    # user will be on a given day). Past race names already appear
                    # here as activity names.
                    cur.execute(
                        """
                        SELECT date::text, competition AS name FROM competitions
                        WHERE date <= (NOW() AT TIME ZONE 'Europe/Podgorica')::date
                        ORDER BY date
                        """
                    )
                    race_days = cur.fetchall()
                    zones_row = None
                    custom_zones = None
                    if with_hr:
                        cur.execute("SELECT hr_zones, lt_hr, synced_at FROM garmin_metrics WHERE id = 1")
                        zones_row = cur.fetchone()
                        # Athlete's own zones (migration 024) win over Garmin's.
                        cur.execute("SELECT * FROM athlete_zones WHERE id = 1")
                        custom_zones = cur.fetchone()
                    garmin_synced = zones_row["synced_at"] if zones_row else None
                    zones_updated = custom_zones["updated_at"] if custom_zones else None
                    races_key = f"{len(race_days)}:{race_days[-1]['date'] if race_days else ''}"
                    etag_src = f"{after_date}:{with_hr}:{latest['synced']}:{latest['streams']}:{latest['weather']}:{garmin_synced}:{zones_updated}:{races_key}"
                    etag = '"' + hashlib.md5(etag_src.encode()).hexdigest() + '"'
                    if self.headers.get("If-None-Match") == etag:
                        self.send_response(304)
                        self.send_header("ETag", etag)
                        self.end_headers()
                        return

                    cur.execute(
                        """
                        SELECT a.strava_id,
                               a.date::text,
                               a.name,
                               a.distance_km,
                               a.moving_sec,
                               a.elapsed_sec,
                               a.avg_hr,
                               a.elevation_m,
                               a.relative_effort,
                               a.fitness_score,
                               a.fitness_delta,
                               a.atl_score,
                               a.gap_sec_per_km,
                               a.hr_hist_min,
                               a.hr_hist_sec,
                               a.hr_hist_m,
                               a.hr_drift_pct,
                               a.efforts,
                               to_char(a.start_local, 'YYYY-MM-DD"T"HH24:MI') AS start_local,
                               a.avg_cadence,
                               a.temp_c,
                               g.name AS gear_name
                        FROM activities a
                        LEFT JOIN gear g ON g.id = a.gear_id
                        WHERE a.date >= %s
                        ORDER BY a.date DESC
                        """,
                        (after_date,),
                    )
                    act_rows = cur.fetchall()

                    cur.execute(
                        """
                        SELECT id, name, total_km, limit_km, image_url
                        FROM gear
                        ORDER BY total_km DESC
                        """
                    )
                    gear_rows = cur.fetchall()

            activities = []
            for r in act_rows:
                dist = float(r["distance_km"])
                # Use moving_sec for both display time and pace (matches original behavior)
                time_sec = r["moving_sec"] or r["elapsed_sec"]
                activities.append(
                    {
                        "date": r["date"],
                        "name": r["name"],
                        "strava_id": r["strava_id"],
                        "km": round(dist, 2),
                        "elapsed_sec": time_sec,
                        "avg_pace": format_pace(time_sec, dist),
                        "avg_hr": r["avg_hr"],
                        "elevation": float(r["elevation_m"]) if r["elevation_m"] is not None else None,
                        "relative_effort": r["relative_effort"],
                        "fitness_score": round(r["fitness_score"]) if r["fitness_score"] is not None else None,
                        "fitness_delta": round(r["fitness_delta"]) if r["fitness_delta"] is not None else None,
                        "atl_score": round(r["atl_score"], 1) if r["atl_score"] is not None else None,
                        "gap_pace": format_pace(r["gap_sec_per_km"], 1) if r["gap_sec_per_km"] else None,
                        "gap_sec": round(float(r["gap_sec_per_km"]), 1) if r["gap_sec_per_km"] else None,
                        "start_local": r["start_local"],
                        "cadence": round(float(r["avg_cadence"]), 1) if r["avg_cadence"] else None,
                        "temp_c": float(r["temp_c"]) if r["temp_c"] is not None else None,
                        "hr_drift": float(r["hr_drift_pct"]) if r["hr_drift_pct"] is not None else None,
                        "gear": r["gear_name"] or "",
                    }
                )
                if with_hr:
                    # Per-bpm data and best efforts are heavier: analytics tabs only.
                    activities[-1]["hr_hist"] = (
                        {"min": r["hr_hist_min"], "sec": r["hr_hist_sec"],
                         "m": [float(x) for x in r["hr_hist_m"]] if r["hr_hist_m"] else None}
                        if r["hr_hist_sec"] else None
                    )
                    activities[-1]["efforts"] = r["efforts"] or None

            gear_summary = {
                g["name"]: {
                    "id": g["id"],
                    "total_km": round(float(g["total_km"] or 0), 2),
                    "limit_km": g["limit_km"],
                    "image_url": g["image_url"],
                }
                for g in gear_rows
            }

            if fmt == "csv":
                buf = io.StringIO()
                writer = csv.writer(buf)
                writer.writerow([
                    "date", "name", "strava_id", "distance_km", "moving_sec",
                    "elapsed_sec", "avg_hr", "elevation_m", "relative_effort",
                    "fitness_score", "gear",
                ])
                for r in act_rows:
                    writer.writerow([
                        r["date"], r["name"], r["strava_id"],
                        round(float(r["distance_km"]), 2),
                        r["moving_sec"] or "", r["elapsed_sec"] or "",
                        r["avg_hr"] or "",
                        float(r["elevation_m"]) if r["elevation_m"] is not None else "",
                        r["relative_effort"] or "",
                        round(r["fitness_score"]) if r["fitness_score"] is not None else "",
                        r["gear_name"] or "",
                    ])
                body = buf.getvalue().encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/csv; charset=utf-8")
                self.send_header("Content-Disposition", 'attachment; filename="activities.csv"')
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            body = {
                "activities": activities,
                "gear_summary": gear_summary,
                "race_days": [{"date": r["date"], "name": r["name"]} for r in race_days],
            }
            if with_hr:
                body["hr_zones"] = resolve_zones(
                    zones_row["hr_zones"] if zones_row else None,
                    zones_row["lt_hr"] if zones_row else None,
                    custom_zones,
                )
                body["zones"] = zones_payload(custom_zones)
            send_json(self, 200, body,
                      extra_headers={"ETag": etag, "Cache-Control": "private, no-cache"})

        except PermissionError as e:
            send_json(self, 401, {"error": str(e)})
        except Exception as e:
            send_error(self, e)
