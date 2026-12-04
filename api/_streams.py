"""Per-activity stream analysis: HR histogram (time and grade-adjusted distance
per bpm), grade-adjusted pace, best efforts and aerobic decoupling.

Not a deployed endpoint (underscore prefix) — called from sync_strava.sync_strava().

Strava's streams endpoint costs one API request per activity and the app has
a 100-requests-per-15-minutes limit, so each sync processes a small batch under
a time budget: newest runs first, then older ones as backfill.

The HR histogram is stored per bpm (not per zone) so zone boundaries can change
on the client without re-fetching streams.

STREAMS_VERSION marks what a processed row contains. Bump it when the analysis
gains a new output: rows from an older version are re-processed (same single
streams request per run, inside the same batch/time budget), newest first.
"""
import json
import logging
import time

import requests

# Gaps longer than this between samples are pauses (auto-pause / stops), not running.
MAX_SAMPLE_GAP_SEC = 30
MIN_GAP_DISTANCE_M = 500
MAX_GRADE = 0.45  # Minetti's model is fitted to ±45%

# 1: HR histogram + GAP. 2: + best efforts. 3: + grade-adjusted metres per bpm,
# aerobic decoupling, best efforts 400 m – marathon (efforts JSONB).
STREAMS_VERSION = 3

# Best-effort distances (m) with their own activities column (Records progression).
BEST_EFFORTS = {1000: "best_1k_sec", 5000: "best_5k_sec", 10000: "best_10k_sec", 21097: "best_hm_sec"}
# Every distance of the best-efforts curve, stored in activities.efforts.
EFFORT_DISTANCES = (400, 800, 1000, 1609, 3000, 5000, 10000, 15000, 21097, 30000, 42195)

# Aerobic decoupling: skip the warm-up, and only judge runs long enough to drift.
DRIFT_WARMUP_SEC = 10 * 60
DRIFT_MIN_SEC = 40 * 60
# Faster than 2:05/km between two samples is a GPS jump, not running.
MAX_SEGMENT_SPEED = 8.0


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


def _flat_equiv(streams: dict, i: int) -> float:
    """Grade-adjusted metres covered in the interval closing at sample i (0 if unknown)."""
    dist = streams.get("distance") or []
    grade = streams.get("grade_smooth") or []
    if i >= len(dist) or dist[i] is None or dist[i - 1] is None:
        return 0.0
    seg = dist[i] - dist[i - 1]
    if seg <= 0:
        return 0.0
    g = (grade[i] or 0) / 100 if i < len(grade) else 0.0
    return seg * minetti_cost(g) / _FLAT_COST


def hr_profile(streams: dict) -> tuple[int, list[int], list[float]] | None:
    """Per bpm: moving seconds and grade-adjusted metres, as
    (min_bpm, [sec...], [metres...]). Pace at any HR band = sec / metres, so the
    client can trend "pace at Z2" without re-fetching streams. Leading/trailing
    empty buckets are trimmed; None without an HR stream."""
    hr = streams.get("heartrate")
    if not hr:
        return None
    secs: dict[int, int] = {}
    metres: dict[int, float] = {}
    for i, dt in _moving_intervals(streams):
        if i < len(hr) and hr[i]:
            bpm = int(round(hr[i]))
            secs[bpm] = secs.get(bpm, 0) + dt
            metres[bpm] = metres.get(bpm, 0.0) + _flat_equiv(streams, i)
    if not secs:
        return None
    lo, hi = min(secs), max(secs)
    return (lo, [secs.get(b, 0) for b in range(lo, hi + 1)],
            [round(metres.get(b, 0.0), 1) for b in range(lo, hi + 1)])


def hr_histogram(streams: dict) -> tuple[int, list[int]] | None:
    """Seconds spent at each bpm, as (min_bpm, [sec at min_bpm, sec at min_bpm+1, ...])."""
    prof = hr_profile(streams)
    return (prof[0], prof[1]) if prof else None


def aerobic_decoupling(streams: dict) -> float | None:
    """Pa:HR drift in %: how much grade-adjusted speed per heartbeat fell from the
    first half to the second half of the run (after a DRIFT_WARMUP_SEC warm-up).
    < 5 % = aerobically durable. None without HR / distance or under DRIFT_MIN_SEC."""
    hr = streams.get("heartrate")
    if not hr or not streams.get("distance"):
        return None
    samples = []  # (moving clock, dt, flat-equivalent m, bpm)
    clock = 0
    for i, dt in _moving_intervals(streams):
        clock += dt
        if clock <= DRIFT_WARMUP_SEC or i >= len(hr) or not hr[i]:
            continue
        samples.append((clock, dt, _flat_equiv(streams, i), hr[i]))
    if not samples or samples[-1][0] - DRIFT_WARMUP_SEC < DRIFT_MIN_SEC:
        return None
    mid = (samples[0][0] + samples[-1][0]) / 2
    halves = [[0.0, 0.0, 0.0], [0.0, 0.0, 0.0]]  # metres, seconds, beats
    for c, dt, m, bpm in samples:
        h = halves[0 if c <= mid else 1]
        h[0] += m
        h[1] += dt
        h[2] += bpm * dt
    ef = []
    for m, sec, beats in halves:
        if sec <= 0 or beats <= 0 or m <= 0:
            return None
        ef.append((m / sec) / (beats / sec))
    return round((ef[0] - ef[1]) / ef[0] * 100, 1)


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
        m = _flat_equiv(streams, i)
        if m <= 0:
            continue
        moving_sec += dt
        flat_equiv_m += m
    if flat_equiv_m < MIN_GAP_DISTANCE_M:
        return None
    return moving_sec / (flat_equiv_m / 1000)


def _effort_track(streams: dict) -> tuple[list[float], list[float]] | None:
    """Cumulative (distance m, time s) for best-effort search.

    Short stops (≤ MAX_SAMPLE_GAP_SEC between samples, e.g. a traffic light)
    keep their time — a record should include them. Longer gaps (the watch
    was paused) are cut out entirely. A segment faster than MAX_SEGMENT_SPEED
    is a GPS jump: its time counts, its distance doesn't.
    """
    t = streams.get("time") or []
    dist = streams.get("distance") or []
    n = min(len(t), len(dist))
    if n < 2:
        return None
    cum_d, cum_t = [0.0], [0.0]
    for i in range(1, n):
        dt = t[i] - t[i - 1]
        if dt <= 0 or dt > MAX_SAMPLE_GAP_SEC:
            continue
        seg = (dist[i] or 0) - (dist[i - 1] or 0)
        if seg < 0 or seg / dt > MAX_SEGMENT_SPEED:
            seg = 0.0
        cum_d.append(cum_d[-1] + seg)
        cum_t.append(cum_t[-1] + dt)
    return cum_d, cum_t


def best_efforts(streams: dict, distances=tuple(BEST_EFFORTS)) -> dict[int, float]:
    """Fastest time (s) over each distance (default: BEST_EFFORTS), as a sliding window.

    For every end sample the window start is placed exactly `distance` metres
    earlier, interpolating inside the sample interval, so results don't depend
    on the sampling rate. Distances longer than the run are omitted.
    """
    track = _effort_track(streams)
    if not track:
        return {}
    cum_d, cum_t = track
    out = {}
    for target in distances:
        if cum_d[-1] < target:
            continue
        best = None
        i = 0
        for j in range(1, len(cum_d)):
            start_d = cum_d[j] - target
            if start_d < 0:
                continue
            # Last sample at or before the window start.
            while i + 1 < j and cum_d[i + 1] <= start_d:
                i += 1
            d0, d1 = cum_d[i], cum_d[i + 1]
            frac = (start_d - d0) / (d1 - d0) if d1 > d0 else 0.0
            start_t = cum_t[i] + frac * (cum_t[i + 1] - cum_t[i])
            elapsed = cum_t[j] - start_t
            if best is None or elapsed < best:
                best = elapsed
        if best is not None:
            out[target] = round(best, 1)
    return out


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
    """Analyse streams for runs not processed yet, or processed by an older
    STREAMS_VERSION. Returns the count."""
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, strava_id FROM activities
            WHERE streams_fetched_at IS NULL OR streams_version < %s
            ORDER BY date DESC, id DESC
            LIMIT %s
            """,
            (STREAMS_VERSION, limit),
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
        prof = hr_profile(streams)
        gap = gap_pace(streams)
        efforts = best_efforts(streams, EFFORT_DISTANCES)
        drift = aerobic_decoupling(streams)
        with conn.cursor() as cur:
            cur.execute(
                f"""
                UPDATE activities
                SET hr_hist_min = %s, hr_hist_sec = %s, gap_sec_per_km = %s,
                    {", ".join(f"{col} = %s" for col in BEST_EFFORTS.values())},
                    hr_hist_m = %s, hr_drift_pct = %s, efforts = %s,
                    streams_version = %s, streams_fetched_at = NOW()
                WHERE id = %s
                """,
                (prof[0] if prof else None, prof[1] if prof else None,
                 round(gap, 1) if gap else None,
                 *[efforts.get(d) for d in BEST_EFFORTS],
                 prof[2] if prof else None, drift,
                 json.dumps({str(d): t for d, t in efforts.items()}) if efforts else None,
                 STREAMS_VERSION, act_id),
            )
        conn.commit()
        done += 1
    return done
