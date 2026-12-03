import os
import sys
sys.path.insert(0, os.path.dirname(__file__))

from http.server import BaseHTTPRequestHandler

import psycopg2.extras

from _db import BadRequest, get_conn, read_json_body, send_error, send_json, validate, verify_read_token, verify_token


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            verify_read_token(self.headers)

            with get_conn() as conn:
                with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                    cur.execute(
                        "SELECT id, competition, location, date::text, distance, time, rank, link "
                        "FROM competitions ORDER BY date ASC"
                    )
                    rows = cur.fetchall()

            send_json(self, 200, [dict(r) for r in rows])

        except PermissionError as e:
            send_json(self, 401, {"error": str(e)})
        except Exception as e:
            send_error(self, e)

    def do_POST(self):
        try:
            verify_token(self.headers)

            payload = read_json_body(self)

            errs = validate(payload, {
                "competition": {"required": True, "type": str, "min_len": 1},
                "date": {"required": True, "type": str, "min_len": 1},
                "distance": {"required": True, "type": str, "min_len": 1},
            })
            if errs:
                return send_json(self, 400, {"error": "; ".join(errs)})

            competition = payload["competition"].strip()
            date = payload["date"].strip()
            distance = payload["distance"].strip()
            location = (payload.get("location") or "").strip() or None
            time = (payload.get("time") or "").strip() or None
            rank = (payload.get("rank") or "").strip() or None
            link = (payload.get("link") or "").strip() or None

            with get_conn() as conn:
                with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                    cur.execute(
                        "INSERT INTO competitions (competition, location, date, distance, time, rank, link) "
                        "VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id, competition, location, date::text, distance, time, rank, link",
                        (competition, location, date, distance, time, rank, link),
                    )
                    row = dict(cur.fetchone())
                conn.commit()

            send_json(self, 201, row)

        except PermissionError as e:
            send_json(self, 401, {"error": str(e)})
        except BadRequest as e:
            send_json(self, 400, {"error": str(e)})
        except KeyError as e:
            send_json(self, 400, {"error": f"Missing field: {e}"})
        except Exception as e:
            send_error(self, e)

    def do_PATCH(self):
        try:
            verify_token(self.headers)

            payload = read_json_body(self)

            errs = validate(payload, {
                "id": {"required": True, "type": (int,)},
                "competition": {"required": True, "type": str, "min_len": 1},
                "date": {"required": True, "type": str, "min_len": 1},
                "distance": {"required": True, "type": str, "min_len": 1},
            })
            if errs:
                return send_json(self, 400, {"error": "; ".join(errs)})

            record_id = payload["id"]
            competition = payload["competition"].strip()
            date = payload["date"].strip()
            distance = payload["distance"].strip()
            location = (payload.get("location") or "").strip() or None
            time = (payload.get("time") or "").strip() or None
            rank = (payload.get("rank") or "").strip() or None
            link = (payload.get("link") or "").strip() or None

            with get_conn() as conn:
                with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                    cur.execute(
                        "UPDATE competitions SET competition=%s, location=%s, date=%s, distance=%s, time=%s, rank=%s, link=%s "
                        "WHERE id=%s RETURNING id, competition, location, date::text, distance, time, rank, link",
                        (competition, location, date, distance, time, rank, link, record_id),
                    )
                    row = cur.fetchone()
                    if not row:
                        raise KeyError("Record not found")
                    row = dict(row)
                conn.commit()

            send_json(self, 200, row)

        except PermissionError as e:
            send_json(self, 401, {"error": str(e)})
        except BadRequest as e:
            send_json(self, 400, {"error": str(e)})
        except KeyError as e:
            send_json(self, 404, {"error": str(e)})
        except Exception as e:
            send_error(self, e)
