import os
import sys
sys.path.insert(0, os.path.dirname(__file__))

from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse
from datetime import datetime, date, timedelta
import calendar

import psycopg2.extras

from _db import get_conn, send_error, send_json


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            query = parse_qs(urlparse(self.path).query)
            from_date = query.get("from", [None])[0]
            to_date = query.get("to", [None])[0]
            if from_date and to_date:
                start = from_date
                end = to_date
            else:
                now = datetime.now()
                year = int(query.get("year", [now.year])[0])
                month = int(query.get("month", [now.month])[0])
                _, last_day = calendar.monthrange(year, month)
                start = date(year, month, 1).isoformat()
                end = date(year, month, last_day).isoformat()

            with get_conn(readonly=True) as conn:
                with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                    cur.execute(
                        """
                        SELECT garmin_id::text AS id,
                               date::text,
                               name,
                               activity_type,
                               distance_km,
                               duration_sec,
                               calories,
                               aerobic_te,
                               anaerobic_te
                        FROM garmin_activities
                        WHERE date >= %s AND date <= %s
                        ORDER BY date ASC, garmin_id ASC
                        """,
                        (start, end),
                    )
                    rows = cur.fetchall()

                    # Actual runs over the same range, so the client can show plan vs. fact.
                    cur.execute(
                        """
                        SELECT strava_id, date::text, name, distance_km, moving_sec
                        FROM activities
                        WHERE date >= %s AND date <= %s
                        ORDER BY date ASC, id ASC
                        """,
                        (start, end),
                    )
                    actual_rows = cur.fetchall()

                    # Past plans are only kept since the TRUNCATE-free sync shipped
                    # (Garmin drops completed workouts from its feed), so before the
                    # earliest stored plan there's no record of what was planned.
                    cur.execute("SELECT MIN(date)::text AS since FROM garmin_activities")
                    tracked_since = cur.fetchone()["since"]

            planned = []
            for r in rows:
                planned.append({
                    "id": str(r["id"]),
                    "date": r["date"],
                    "name": r["name"] or "",
                    "activity_type": r["activity_type"] or "",
                    "distance_km": float(r["distance_km"]) if r["distance_km"] is not None else 0.0,
                    "duration_sec": r["duration_sec"] or 0,
                    "calories": r["calories"],
                    "aerobic_te": float(r["aerobic_te"]) if r["aerobic_te"] is not None else None,
                    "anaerobic_te": float(r["anaerobic_te"]) if r["anaerobic_te"] is not None else None,
                })
            actual = [
                {
                    "strava_id": r["strava_id"],
                    "date": r["date"],
                    "name": r["name"] or "",
                    "km": round(float(r["distance_km"]), 2),
                    "moving_sec": r["moving_sec"] or 0,
                }
                for r in actual_rows
            ]
            send_json(self, 200, {"planned": planned, "actual": actual, "plan_tracked_since": tracked_since})

        except Exception as e:
            send_error(self, e)
