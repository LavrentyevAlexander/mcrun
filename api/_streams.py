"""Per-activity stream analysis: HR histogram (time in zone) and grade-adjusted pace.

Not a deployed endpoint (underscore prefix) — called from sync_strava.sync_strava().

Strava's streams endpoint costs one API request per activity and the app has
a 100-requests-per-15-minutes limit, so each sync processes a small batch under
a time budget: newest runs first, then older ones as backfill.

The HR histogram is stored per bpm (not per zone) so zone boundaries can change
on the client without re-fetching streams.
"""
import logging
import time

import requests

# Gaps longer than this between samples are pauses (auto-pause / stops), not running.
MAX_SAMPLE_GAP_SEC = 30
MIN_GAP_DISTANCE_M = 500
MAX_GRADE = 0.45  # Minetti's model is fitted to ±45%


def minetti_cost(grade: float) -> float:
    """Energy cost of running (J/kg/m) at a fractional grade — Minetti et al. 2002."""
    i = max(-MAX_GRADE, min(MAX_GRADE, grade))
    return 155.4 * i**5 - 30.4 * i**4 - 43.3 * i**3 + 46.3 * i**2 + 19.5 * i + 3.6


_FLAT_COST = minetti_cost(0.0)


def _moving_intervals(streams: dict):
    """Yield (index, dt) for each sample that closes a moving interval."""
    t = streams.get("time") or []
    moving = streams.get("moving")
    for i in range(1, len(t)):
        dt = t[i] - t[i - 1]
        if dt <= 0 or dt > MAX_SAMPLE_GAP_SEC:
            continue
        if moving is not None and i < len(moving) and not moving[i]:
            continue
        yield i, dt


def hr_histogram(streams: dict) -> tuple[int, list[int]] | None:
    """Seconds spent at each bpm, as (min_bpm, [sec at min_bpm, sec at min_bpm+1, ...]).

    Leading/trailing empty buckets are trimmed. None when there is no HR stream.
    """
    hr = streams.get("heartrate")
    if not hr:
        return None
    counts: dict[int, int] = {}
    for i, dt in _moving_intervals(streams):
        if i < len(hr) and hr[i]:
            bpm = int(round(hr[i]))
            counts[bpm] = counts.get(bpm, 0) + dt
    if not counts:
        return None
    lo, hi = min(counts), max(counts)
    return lo, [counts.get(b, 0) for b in range(lo, hi + 1)]


def gap_pace(streams: dict) -> float | None:
    """Grade-adjusted pace in seconds per km over moving time, or None."""
    dist = streams.get("distance")
    grade = streams.get("grade_smooth")
    if not dist or not grade:
        return None
    moving_sec = 0
    flat_equiv_m = 0.0
    for i, dt in _moving_intervals(streams):
        if i >= len(dist) or i >= len(grade):
            continue
        seg = dist[i] - dist[i - 1]
        if seg <= 0:
            continue
        moving_sec += dt
        flat_equiv_m += seg * minetti_cost((grade[i] or 0) / 100) / _FLAT_COST
    if flat_equiv_m < MIN_GAP_DISTANCE_M:
        return None
    return moving_sec / (flat_equiv_m / 1000)


def fetch_streams(token: str, strava_id: int) -> dict:
    """{key: data} for the activity's streams; {} when it has none (e.g. manual entry)."""
    resp = requests.get(
        f"https://www.strava.com/api/v3/activities/{strava_id}/streams",
        headers={"Authorization": f"Bearer {token}"},
        params={"keys": "time,heartrate,distance,grade_smooth,moving", "key_by_type": "true"},
        timeout=30,
    )
    if resp.status_code == 404:
        return {}
    resp.raise_for_status()
    return {k: v.get("data") for k, v in (resp.json() or {}).items() if isinstance(v, dict)}


def sync_streams(conn, token: str, budget_sec: float = 8.0, limit: int = 15) -> int:
    """Analyse streams for runs that haven't been processed yet. Returns the count."""
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, strava_id FROM activities
            WHERE streams_fetched_at IS NULL
            ORDER BY date DESC, id DESC
            LIMIT %s
            """,
            (limit,),
        )
        pending = cur.fetchall()

    started = time.monotonic()
    done = 0
    for act_id, strava_id in pending:
        if time.monotonic() - started > budget_sec:
            break
        try:
            streams = fetch_streams(token, strava_id)
        except requests.HTTPError as e:
            if e.response is not None and e.response.status_code == 429:
                logging.warning("Strava rate limit hit during streams backfill — stopping batch")
                break
            logging.warning("Streams fetch failed for %s: %s", strava_id, e)
            continue
        hist = hr_histogram(streams)
        gap = gap_pace(streams)
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE activities
                SET hr_hist_min = %s, hr_hist_sec = %s, gap_sec_per_km = %s,
                    streams_fetched_at = NOW()
                WHERE id = %s
                """,
                (hist[0] if hist else None, hist[1] if hist else None,
                 round(gap, 1) if gap else None, act_id),
            )
        conn.commit()
        done += 1
    return done
