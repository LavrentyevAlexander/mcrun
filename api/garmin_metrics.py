import os
import sys
sys.path.insert(0, os.path.dirname(__file__))

from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlparse

import psycopg2.extras

import json

from _db import BadRequest, get_conn, read_json_body, send_error, send_json, verify_read_token, verify_token
from _zones import validate_custom_zones


MAX_DAYS = 730

_DAILY_COLS = (
    "sleep_score", "sleep_sec", "deep_sec", "light_sec", "rem_sec", "awake_sec",
    "hrv_avg", "hrv_status", "resting_hr", "avg_sleep_stress", "respiration_avg",
    "body_battery_charged", "training_readiness",
)


def daily_health(days: int) -> list[dict]:
    """Nights whose wake-up date falls in the last `days` days, oldest first."""
    with get_conn(readonly=True) as conn:
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            cur.execute(
                f"""
                SELECT date::text, {", ".join(_DAILY_COLS)},
                       to_char(sleep_start, 'YYYY-MM-DD"T"HH24:MI') AS sleep_start,
                       to_char(sleep_end, 'YYYY-MM-DD"T"HH24:MI') AS sleep_end
                FROM daily_health
                WHERE date > (NOW() AT TIME ZONE 'Europe/Podgorica')::date - %s
                ORDER BY date
                """,
                (days,),
            )
            rows = cur.fetchall()
    for r in rows:
        for k in ("hrv_avg", "avg_sleep_stress", "respiration_avg"):
            if r[k] is not None:
                r[k] = round(float(r[k]), 1)
    return rows


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            try:
                verify_read_token(self.headers)
            except PermissionError as e:
                return send_json(self, 401, {"error": str(e)})

            # ?days=N → per-night history from daily_health instead of today's snapshot.
            days = parse_qs(urlparse(self.path).query).get("days", [None])[0]
            if days is not None:
                try:
                    days = int(days)
                except ValueError:
                    return send_json(self, 400, {"error": "'days' must be an integer"})
                return send_json(self, 200, {"daily": daily_health(max(1, min(days, MAX_DAYS)))})

            with get_conn(readonly=True) as conn:
                with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                    cur.execute(
                        """
                        SELECT vo2_max, fitness_age, training_status,
                               training_load, acute_load,
                               hrv_last_night, hrv_weekly_avg, hrv_status,
                               training_readiness, readiness_level, readiness_feedback,
                               sleep_score, recovery_time, acwr_feedback,
                               resting_hr, resting_hr_7day,
                               race_5k, race_10k, race_hm, race_marathon,
                               sleep_score_feedback, recovery_time_feedback, vo2_max_label,
                               lt_hr, lt_pace, endurance_score, endurance_label,
                               avg_stress, heat_acclim_level,
                               synced_at::text
                        FROM garmin_metrics
                        WHERE id = 1
                        """
                    )
                    row = cur.fetchone()

            if not row:
                return send_json(self, 200, None)

            send_json(self, 200, {
                "vo2_max": float(row["vo2_max"]) if row["vo2_max"] is not None else None,
                "fitness_age": row["fitness_age"],
                "training_status": row["training_status"],
                "training_load": float(row["training_load"]) if row["training_load"] is not None else None,
                "acute_load": float(row["acute_load"]) if row["acute_load"] is not None else None,
                "hrv_last_night": row["hrv_last_night"],
                "hrv_weekly_avg": row["hrv_weekly_avg"],
                "hrv_status": row["hrv_status"],
                "training_readiness": row["training_readiness"],
                "readiness_level": row["readiness_level"],
                "readiness_feedback": row["readiness_feedback"],
                "sleep_score": row["sleep_score"],
                "recovery_time": row["recovery_time"],
                "acwr_feedback": row["acwr_feedback"],
                "resting_hr": row["resting_hr"],
                "resting_hr_7day": row["resting_hr_7day"],
                "race_5k": row["race_5k"],
                "race_10k": row["race_10k"],
                "race_hm": row["race_hm"],
                "race_marathon": row["race_marathon"],
                "sleep_score_feedback": row["sleep_score_feedback"],
                "recovery_time_feedback": row["recovery_time_feedback"],
                "vo2_max_label": row["vo2_max_label"],
                "lt_hr": row["lt_hr"],
                "lt_pace": row["lt_pace"],
                "endurance_score": row["endurance_score"],
                "endurance_label": row["endurance_label"],
                "avg_stress": row["avg_stress"],
                "heat_acclim_level": row["heat_acclim_level"],
                "synced_at": row["synced_at"],
            })

        except Exception as e:
            send_error(self, e)

    def do_PUT(self):
        """?zones=1 → save the athlete's own training zones (athlete_zones).

        Lives here, not in its own file, because of the 12-function cap.
        """
        try:
            verify_token(self.headers)
            if parse_qs(urlparse(self.path).query).get("zones", [None])[0] != "1":
                return send_json(self, 404, {"error": "Not found"})
            try:
                z = validate_custom_zones(read_json_body(self))
            except ValueError as e:
                raise BadRequest(str(e))
            cols = ["source", "lthr", "hr_bounds", "hr_labels", "threshold_pace_sec", "pace_bounds",
                    "pace_labels", "threshold_power_w", "power_bounds", "power_labels"]
            json_cols = {"hr_bounds", "hr_labels", "pace_bounds", "pace_labels", "power_bounds", "power_labels"}
            vals = [json.dumps(z[c]) if c in json_cols and z[c] is not None else z[c] for c in cols]
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        f"""
                        INSERT INTO athlete_zones (id, {", ".join(cols)}, updated_at)
                        VALUES (1, {", ".join(["%s"] * len(cols))}, NOW())
                        ON CONFLICT (id) DO UPDATE SET
                            {", ".join(f"{c} = EXCLUDED.{c}" for c in cols)}, updated_at = NOW()
                        """,
                        vals,
                    )
                conn.commit()
            send_json(self, 200, {"ok": True})
        except PermissionError as e:
            send_json(self, 401, {"error": str(e)})
        except BadRequest as e:
            send_json(self, 400, {"error": str(e)})
        except Exception as e:
            send_error(self, e)
