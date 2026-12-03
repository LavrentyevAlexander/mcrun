import os
import sys
sys.path.insert(0, os.path.dirname(__file__))

from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

import psycopg2.extras

from _db import get_conn, send_error, send_json
from _streams import BEST_EFFORTS

_EFFORT_LABELS = {1000: "1 km", 5000: "5 km", 10000: "10 km", 21097: "Half marathon"}


def monthly_best_efforts(cur, record_sec: dict) -> list[dict]:
    """Per best-effort distance: the fastest segment in each month (from Strava
    streams, api/_streams.py) and the current Garmin record for that distance."""
    out = []
    for distance_m, col in BEST_EFFORTS.items():
        # col comes from the BEST_EFFORTS constant, never from the request.
        cur.execute(
            f"""
            SELECT DISTINCT ON (to_char(date, 'YYYY-MM'))
                   to_char(date, 'YYYY-MM') AS month, {col} AS sec,
                   date::text, strava_id, name
            FROM activities
            WHERE {col} IS NOT NULL
            ORDER BY to_char(date, 'YYYY-MM'), {col}, date
            """
        )
        out.append({
            "distance_m": distance_m,
            "label": _EFFORT_LABELS[distance_m],
            "record_sec": record_sec.get(distance_m),
            "months": [
                {"month": r["month"], "sec": round(float(r["sec"]), 1), "date": r["date"],
                 "strava_id": r["strava_id"], "name": r["name"] or ""}
                for r in cur.fetchall()
            ],
        })
    return out


def format_seconds(total_sec):
    if not total_sec:
        return "—"
    total_sec = round(total_sec)
    h = total_sec // 3600
    m = (total_sec % 3600) // 60
    s = total_sec % 60
    if h > 0:
        return f"{h}:{m:02d}:{s:02d}"
    return f"{m}:{s:02d}"


def format_pace(distance_m, total_sec):
    if not distance_m or not total_sec:
        return "—"
    pace_sec = total_sec / (distance_m / 1000)
    return f"{int(pace_sec // 60)}:{int(pace_sec % 60):02d}"


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            # ?progression=1 → {"records": [...], "progression": [...]}; plain GET keeps the list shape.
            with_progression = parse_qs(urlparse(self.path).query).get("progression", ["0"])[0] == "1"
            with get_conn(readonly=True) as conn:
                with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                    cur.execute(
                        """
                        SELECT label, distance_m, time_sec, date::text,
                               garmin_activity_id, activity_name
                        FROM personal_records
                        ORDER BY distance_m ASC
                        """
                    )
                    rows = cur.fetchall()
                    progression = None
                    if with_progression:
                        record_sec = {r["distance_m"]: r["time_sec"] for r in rows if r["time_sec"]}
                        progression = monthly_best_efforts(cur, record_sec)

            results = [
                {
                    "label": r["label"],
                    "distance_m": r["distance_m"],
                    "time": format_seconds(r["time_sec"]),
                    "pace": format_pace(r["distance_m"], r["time_sec"]),
                    "date": r["date"] or "—",
                    "activity_id": r["garmin_activity_id"] or 0,
                    "activity_name": r["activity_name"] or "",
                }
                for r in rows
            ]

            if progression is not None:
                return send_json(self, 200, {"records": results, "progression": progression})
            send_json(self, 200, results)

        except Exception as e:
            send_error(self, e)
