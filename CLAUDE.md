# CLAUDE.md — McRun

Project context and conventions for Claude Code.

## What this project is

Personal running dashboard for one user. React SPA (`src/App.tsx` holds all state and data fetching; one presentational component per tab under `src/components/tabs/`) + Python serverless functions (`api/*.py`) deployed on Vercel. PostgreSQL as the only data store.

## Access control (everything is behind sign-in)

`middleware.ts` (Vercel Routing Middleware, logic in `server/auth.ts`, tests in `server/auth.test.ts`) is the **single gate** for pages and `/api/*`; don't add per-route checks for reads.

- Signed out: only `/` (the app renders a data-free home — picture, quote, weather, «Войти»), `/login`, `/api/auth/*`, `/api/cron_sync` (checks `CRON_SECRET` itself) and static files are reachable. Other pages → 302 `/login?next=…`; other `/api/*` → 401 `{"error":"Unauthorized"}`. The weather comes straight from open-meteo in the browser.
- Signed in = HttpOnly cookie `mcrun_session` = `<b64url(json)>.<b64url(HMAC-SHA256(SESSION_SECRET, b64url(json)))>`, 30 days, `SameSite=Lax`. Stateless: rotate `SESSION_SECRET` to sign everyone out.
- `/api/auth/login` (POST `{credential}`), `/api/auth/logout`, `/api/auth/me` are answered by the middleware itself — no extra serverless function (12-function cap). Login verifies the Google ID token (RS256 against Google's JWKS, `aud` = `GOOGLE_CLIENT_ID`, issuer, expiry, verified `ALLOWED_EMAIL`).
- Service token: `Authorization: Bearer <READONLY_TOKEN>` opens every page and `/api/*` for GET/HEAD only; anything else → 403. For automated reports.
- The matcher skips paths with a file extension (static), so `/api/:path*` is listed separately — `/api/stats.py` must not slip past.
- Python keeps a second line of defence for writes: `verify_token` accepts the same cookie (or a Google ID token); `verify_read_token` adds `READONLY_TOKEN`.
- Env: `SESSION_SECRET`, `READONLY_TOKEN`, `GOOGLE_CLIENT_ID`, `ALLOWED_EMAIL` (Production + Preview).

## Architecture

All API routes live in `api/`. Vercel maps each file to `/api/<filename>`. There is no framework — each file defines a `handler` class extending `BaseHTTPRequestHandler`.

Shared utilities are in `api/_db.py`:
- `get_conn()` — psycopg2 connection from `POSTGRES_URL_NON_POOLING` (falls back to `POSTGRES_URL`). Use it for syncs, writes and migrations.
- `get_conn(readonly=True)` — Neon's pooled `POSTGRES_URL` (pgbouncer, transaction mode) with `READ ONLY` transactions. Used by the read-only endpoints: `stats`, `garmin_calendar`, `records`, `sync_status`, GET `garmin_metrics`. A write through it fails with `ReadOnlySqlTransaction`.
- `verify_token(headers)` — the signed session cookie (`session_from_headers`), else a Google ID token as Bearer checked against `ALLOWED_EMAIL`; raises `PermissionError` on failure
- `verify_read_token(headers)` — for read-only GETs: accepts the static `READONLY_TOKEN` env var as `Bearer <token>`, else falls back to `verify_token`. Used by the GETs that check auth themselves: `garmin_metrics`, `competitions`, `utmb`, `/api/stats` CSV (the middleware already gates them). **Never use it on a write** — writes must call `verify_token`, so the read-only token can't modify anything.
- `read_json_body(handler)` — parses the request body; raises `BadRequest` (→ HTTP 400) on malformed JSON
- `send_json(handler, status, data)` — writes JSON response
- `send_error(handler, exc)` — logs the real exception server-side, returns a non-leaking message (use in the catch-all `except Exception`)

Authentication + error-handling pattern (follow this in every write endpoint):
```python
def do_POST(self):
    try:
        verify_token(self.headers)
        payload = read_json_body(self)
        ...
    except PermissionError as e:
        send_json(self, 401, {"error": str(e)})
    except BadRequest as e:
        send_json(self, 400, {"error": str(e)})
    except Exception as e:
        send_error(self, e)
```

The frontend sends no `Authorization` header: same-origin `fetch` carries the session cookie. `App.tsx` learns who is signed in from `GET /api/auth/me`.

## Key files

| File                     | Role                                                              |
|--------------------------|------------------------------------------------------------------|
| `middleware.ts`          | Access gate + `/api/auth/*` (see Access control). Logic in `server/auth.ts`. |
| `src/routes.ts`          | Path routes (`/runs`, `/gear`, …), legacy `#tab` → path, safe `?next=`. |
| `src/App.tsx`            | All frontend state, data fetching, routing. No JSX beyond tab wiring. |
| `src/components/tabs/`    | One presentational component per tab (props in, no fetching).    |
| `src/components/`         | Shared UI: `Navbar`, `Drawer`, `Skeleton`, chart components.     |
| `src/constants.tsx`      | `TAB_META`, `NAV_TABS`, `LOGOS`.                                 |
| `src/utils.ts`           | Pure helpers (`friendlyError`, `isTokenExpired`, date/format).   |
| `src/analytics.ts`       | Pure helpers for the Load / Efficiency / Habits / Performance tabs and shoe-wear warnings (tests in `analytics.test.ts`). |
| `src/components/MiniChart.tsx` | Small SVG `LineChart` / `BarChart` used by the analytics tabs. |
| `src/App.css`            | All styles. CSS variables defined at `:root` in `src/index.css`. |
| `api/_db.py`             | Shared DB/auth/request helpers.                                  |
| `api/_utmb.py`           | UTMB Index + race history sync logic (public UTMB World Series API). Not a deployed endpoint — see note below. |
| `api/stats.py`           | Main read endpoint — activities + gear summary (+ CSV export).   |
| `api/records.py`         | GET Garmin personal records (list). `?progression=1` → `{records, progression}`: fastest 1 km / 5 km / 10 km / HM segment per month from `activities.best_*_sec` + the current record. |
| `api/_streams.py`        | Strava streams → HR histogram (+ metres per bpm), GAP, best efforts, aerobic decoupling, batched backfill. Not a deployed endpoint. |
| `api/_weather.py`        | Air temperature at mid-run from open-meteo (archive / forecast API, no key), batched. Not a deployed endpoint. |
| `api/gear.py`            | Gear CRUD (POST add, PATCH update). Requires auth.               |
| `api/competitions.py`    | Competition CRUD. Requires auth.                                 |
| `api/sync_strava.py`     | Incremental Strava sync + CTL fitness recompute. Requires auth.  |
| `api/sync_garmin.py`     | Garmin records + health metrics sync. Requires auth.             |
| `api/_health.py`         | Per-night sleep / HRV / resting-HR sync into `daily_health`, used by `sync_garmin.py`. Not a deployed endpoint. |
| `api/garmin_metrics.py`  | GET today's Garmin snapshot (`garmin_metrics`), or with `?days=N` (≤730) `{daily: [...]}` from `daily_health`, oldest first. Auth: Google or `READONLY_TOKEN`. PUT `?zones=1` saves the athlete's own training zones (`athlete_zones`, `verify_token`) — here because of the 12-function cap. |
| `api/_calendar.py`       | Planned-workout (Garmin calendar) parse + upsert/prune, used by `sync_garmin.py`. Not a deployed endpoint. |
| `api/garmin_calendar.py` | GET `{planned, actual}` for a date range — Garmin plan + Strava runs, for plan vs. actual. |
| `api/utmb.py`            | GET: UTMB Index history + synced races. POST: manual sync trigger (calls `_utmb.sync_utmb`). Requires auth. |
| `tests/`                 | Python tests (pytest). Frontend tests live next to `src/utils.ts`. |

**Functions run in `fra1` (Frankfurt)** — `vercel.json` `regions`, next to the Neon database in `eu-central-1`. The default `iad1` put a transatlantic round trip on every query (~1.4 s per `garmin_calendar` call, ~0.26 s from `fra1`). **Exception: `cron_sync.py` and `sync_garmin.py` stay in `iad1`** (`functions` overrides in `vercel.json`) — from Frankfurt IPs Garmin answers 429 on the OAuth1→OAuth2 token exchange done at every login. Any new function that talks to Garmin needs the same override.

**Vercel Hobby plan caps a deployment at 12 Serverless Functions.** Every non-underscore-prefixed file directly in `api/` is one function (Vercel skips `_`-prefixed files, same convention as `_db.py`). The project sits exactly at 12 — before adding a new endpoint, either delete/merge an existing one or put the new logic in an underscore-prefixed shared module and reuse an existing route for any HTTP access it needs (this is why `_utmb.py` holds the sync logic but `utmb.py` — not a second file — exposes both GET read and POST manual-trigger).

## Database schema (summary)

```
gear          id, strava_id (nullable), name, total_km, limit_km, image_url, synced_at
activities    id, strava_id, date, name, distance_km, elapsed_sec, moving_sec,
              avg_hr, elevation_m, relative_effort, fitness_score, fitness_delta,
              atl_score, hr_hist_min, hr_hist_sec, gap_sec_per_km,
              best_1k_sec, best_5k_sec, best_10k_sec, best_hm_sec,
              streams_version, streams_fetched_at, gear_id → gear.id,
              start_local, avg_cadence (spm), start_lat, start_lng,          ← activity list
              temp_c, weather_fetched_at,                                    ← open-meteo
              hr_hist_m (grade-adjusted m per bpm), hr_drift_pct, efforts (JSONB {"400": sec, …, "42195": sec})  ← streams v3
personal_records  label, distance_m, time_sec, date, garmin_activity_id, activity_name
                  (Garmin's current bests only; per-month history comes from activities.best_*_sec)
garmin_activities garmin_id (PK), date, name, activity_type, distance_km, duration_sec, … —
                  planned workouts from the Garmin calendar (past ones kept, see below)
competitions  id, competition, date, distance, time, rank, link, created_at
sync_log      source, status, records_synced, error_detail, started_at, finished_at
garmin_metrics  id = 1 (single row, overwritten each sync: today's snapshot), hr_zones JSONB, lt_hr, …
daily_health  date (PK, wake-up date, Europe/Podgorica), sleep_score, sleep_sec, deep_sec,
              light_sec, rem_sec, awake_sec, sleep_start, sleep_end (local wall time),
              hrv_avg, hrv_status, resting_hr, avg_sleep_stress, respiration_avg,
              body_battery_charged, training_readiness, parser_version, synced_at
athlete_zones  id = 1, source, lthr, hr_bounds/hr_labels, threshold_pace_sec, pace_bounds (sec/km, slowest
              first)/pace_labels, threshold_power_w, power_bounds/power_labels, updated_at — own zones (TrainingPeaks)
utmb_index_history  date (unique), general_index, index_20k/50k/100k/100m, nationality, age_group, synced_at
utmb_races    utmb_uri (unique), date, event_name, race_name, distance_km, elevation_m,
              time, pi_category, rank, rank_gender, total_ranked, is_dnf, country
```

Migrations are in `migrations/`, applied in filename order by `migrations/run.sh` (tracked in a `schema_migrations` table). When adding a schema change, create a new numbered migration file — never edit existing ones.

## Frontend conventions

- `src/App.tsx` owns **all** state, effects and `fetch` calls. Tab components in `src/components/tabs/` are presentational — they receive data and callbacks as props and never fetch. Keep new data-fetching logic in `App.tsx`; add a component only when a tab needs its own markup.
- Tabs: `home`, `runs`, `yearly`, `load`, `efficiency`, `habits`, `gear`, `health`, `calendar`, `competitions`, `goals`, `records`, `performance`, `utmb`, each at its own path (`/` for home). Adding a tab requires updating `TAB_META`, the `Tab` type, `TABS` in `src/routes.ts`, a group in `NAV_GROUPS` (`src/constants.tsx`), and the `rewrites` source in `vercel.json`.
- Navigation (signed in only — signed out there is no menu at all): sections are grouped in `NAV_GROUPS` (Home · Training: History/Calendar/Mileage/Load/Efficiency/Habits · Results: Records/Performance/Competitions/Goals/UTMB · Health · Gear). Desktop (≥1024px): groups in the top bar; phones/tablets: the same groups in a fixed bottom bar. A group with several sections shows them as sub-tabs (`.subnav`) under the navbar. The desktop burger holds only the theme switch and sync (avatar + sign-out beside it); the mobile hamburger → `Drawer` holds theme, sync and sign out.
- UI language is English everywhere (Garmin workout names stay as the user typed them). Google button locale is set on `GoogleOAuthProvider`.
- Home illustrations and the sneaker logo are transparent WebP in `public/img/` (made from the original artwork with a colour-to-alpha pass), so they sit on the page colour in both themes. Use `--clr-brand-fill` (not `--clr-brand`) behind white text — it passes WCAG AA — and `--fs-*` tokens for font sizes.
- All-time data (gear + yearly chart) is fetched once on mount via `fetchAllTime()` and stored in `allTimeData`. The History (runs) tab fetches the whole history once with HR data (`/api/stats?after_date=1970-01-01&hr=1`): the table pages through it (25 per page, `paginate`), period chips (4 weeks / 3 months / year / all, `periodStart`) only scope the totals and HR-zone summary, and effort colours compare each run with the previous 28 days of the full history.
- Error messages go through `friendlyError()` before being shown to the user. Each tab has its own `*Error` state — never reuse another tab's error setter.
- Nothing with data is fetched or rendered until `/api/auth/me` says signed in; signed out, `HomeTab` gets `signedIn={false}` and renders no summary. A 401 from any call → `/login?next=<current path>`; after sign-in the page reloads at `next`.
- Analytics tabs (pure maths in `src/analytics.ts`):
  - **Load** (`allTimeData`): CTL/ATL/TSB (`LoadChart`, moved here from Mileage), ACWR = 7-day ÷ 28-day average daily relative effort (warning > 1.3, high > 1.5), Foster weekly monotony (high > 2).
  - **Efficiency** (`runsData`, HR data): pace at Z2 per week from `hr_hist.sec`/`hr_hist.m` with the resolved zone bounds, aerobic decoupling of steady 60 min+ runs (no races/intervals; good < 5 %), GAP table for trail runs (`runFlags().trail`).
  - **Habits** (`allTimeData`): weekday × start-hour heatmap (`start_local`), monthly cadence and stride (distance ÷ steps), pace vs air temperature for easy runs in 5 °C bands.
  - **Performance** (`runsData` + `garminMetrics`): best-efforts curve 400 m–marathon (all time vs last 90 days), Riegel race predictions from the closest 5 km+ effort of the last 90 days (next to Garmin's), this block (4/8/12 weeks) vs the same dates a year earlier.
  - Shoe wear: active shoes (run in the last 60 days) at 600–800 km get a "check" warning, 800 km+ "replace" (Gear tab + Home shoes card), independent of `limit_km`.
- `/api/stats` `race_days` (past competitions, date + name) feeds run classification next to the `competitions` list; with the whole API behind sign-in it's no longer a public slice, but keep it to date + name.

## Strava sync notes

- Incremental: only fetches activities newer than `MAX(date) - 3 days`.
- Two modes. Incremental (default: hourly cron and the "Sync Strava" button): only activities from 3 days before the newest stored run, so edits to older runs don't arrive. Full (`POST /api/sync_strava?full=1`, "Full Strava resync" in the settings menu/drawer): re-reads the whole history, upserts every run (name, shoes, distance…), deletes stored runs Strava no longer returns as a run with shoes (`stale_activity_ids`; aborts instead if Strava returns under half the stored count), and always recomputes training load.
- Gear is upserted from the athlete's shoe list; `strava_id` is the Strava gear ID (string like `"g12345"`).
- The shoe list (incl. new 0 km shoes) only comes with the `profile:read_all` scope on `REFRESH_TOKEN`; without it `GET /athlete` is a summary profile, a warning is logged, and a shoe reaches `gear` only once a synced run uses it (`fetch_gear`).
- `upsert_gear`: a shoe Strava reports for the first time adopts a manual row (`strava_id IS NULL`) with the same name (case/spacing ignored), keeping its photo and `limit_km` instead of creating a duplicate.
- Manually added gear has `strava_id = NULL` (allowed after migration 003).
- The training-load recompute (`_recompute_fitness`) re-fetches the full Strava history, so it only runs when the activity count grew or some rows lack `fitness_score`/`atl_score` — not on every no-op cron tick. It stores end-of-day CTL (`fitness_score`, τ=42) and ATL (`atl_score`, τ=7) per activity via the pure `_load_series`; form (TSB = CTL − ATL) and rest-day decay are derived on the client (`trainingLoadSeries`, taus must match).
- All outbound `requests` calls pass `timeout=30`.
- Order inside `sync_strava()`: activities + gear upsert → training-load recompute (only when needed) → stream analysis → weather.
- The activity upsert also stores `start_local`, `avg_cadence` (Strava's one-foot cadence × 2) and the start point (`run_extras`). Rows synced before migration 023 get them from one "Full Strava resync". A changed start time/point resets `weather_fetched_at`.
- Weather (`api/_weather.py`, after streams): ≤25 runs per sync in ~5 s, newest first, temperature at the mid-run hour for the start point. ERA5 archive for runs ≥6 days old, forecast API (recent past) otherwise; a run whose hour isn't published yet stays pending (given up after 14 days). Runs without a start point are marked done with no temperature.
- Stream analysis (`api/_streams.py`, called at the end of `sync_strava()`): one Strava streams request per run, so each sync processes ≤15 runs within an ~8 s budget (newest first) and stops on HTTP 429. Results:
  - `hr_hist_min` + `hr_hist_sec` — moving seconds per bpm; zones in `HR_ZONES` (`src/constants.tsx`) are applied on the client;
  - `gap_sec_per_km` — Minetti energy-cost model over `grade_smooth` (Strava's public API has no GAP stream);
  - `hr_hist_m` — grade-adjusted metres per bpm, parallel to `hr_hist_sec`, so pace at any HR band = seconds ÷ metres (v3);
  - `hr_drift_pct` — aerobic decoupling: grade-adjusted speed per heartbeat, first vs second half after a 10-min warm-up; only runs with 40+ min after warm-up (v3);
  - `efforts` — best efforts for `EFFORT_DISTANCES` (400 m … marathon) as JSONB (v3);
  - `best_1k_sec` / `best_5k_sec` / `best_10k_sec` / `best_hm_sec` — fastest sliding window over `distance` + `time` (`best_efforts`), start interpolated inside the sample interval. Short stops (≤30 s between samples) count; longer gaps (paused recording) are cut out; segments faster than 8 m/s are GPS jumps and add no distance. NULL when the run is shorter than the distance.
- `streams_fetched_at` marks processed rows (including runs with no streams); `streams_version` says what they contain (`STREAMS_VERSION`: 1 = histogram + GAP, 2 = + best efforts, 3 = + metres per bpm, decoupling, 400 m–marathon efforts). Rows below the current version are re-processed in the same batch/budget — bump it whenever the analysis gains an output. No extra Strava requests: it's the same one streams call per run.
- HR zone bounds (`api/_zones.py`): the athlete's own zones (`athlete_zones`, migration 024, seeded with the TrainingPeaks zones: LTHR 173, Z2 Endurance 140–156; edited in the "Training zones" card on the Efficiency tab; names replace the default labels via `resolvedHrZones`) → Garmin's own zones (`/biometric-service/heartRateZones`, stored in `garmin_metrics.hr_zones` by `sync_garmin`, running entry preferred) → else derived from `lt_hr` (Friel %LTHR: 85/90/95/100) → else `DEFAULT_BOUNDS`. Returned as `hr_zones` by `/api/stats?hr=1`, next to `zones` (pace / power zones, reference only — no power data is stored); `HR_ZONES` in `src/constants.tsx` only supplies labels/colours and the fallback.
- `/api/stats` includes `hr_hist` (with `m`) and `efforts` only with `?hr=1` (History / Efficiency / Performance) to keep the all-time payload small; light per-run fields (`gap_sec`, `start_local`, `cadence`, `temp_c`, `hr_drift`) are always there. Its ETag covers `streams_fetched_at` and `weather_fetched_at` too.

## Workout types (Health + Gear)

`src/utils.ts` holds one set of rules: `runFlags` (race = competition date or race-like name; long = ≥18 km or ≥100 min; intervals = interval/tempo-like name; trail = >25 m climb per km or a shoe with "trail" in its name). `heavyDays` (Health hard-day markers: race > long > intervals) and `classifyRun` (Gear: race > trail > long > intervals > easy) both build on it — change thresholds or names there, not in the tabs. Gear tab: `gearKmByType` = km per type per shoe over the last 90 days. Race dates come from `raceDates`: `/api/stats` `race_days` (past competitions) plus the `competitions` list (which adds future races).

## Garmin calendar (plan vs. actual)

- `garmin_activities` holds **planned workouts**, not completed ones. Garmin drops a scheduled workout from its calendar feed once it's completed, so `_calendar.save_planned` never deletes rows dated today or earlier — they're the only record of the plan. Only future rows Garmin no longer lists (rescheduled/removed) are pruned, and only for months that were fetched successfully.
- `GET /api/garmin_calendar` also returns `plan_tracked_since` (earliest stored plan). Before it no plan was kept (the old sync TRUNCATEd the table), so runs on those days are shown without the "вне плана" badge (`planKnown` in `src/utils.ts`).
- Plan status (`done` / `missed` / `planned`) is derived on the client (`planStatus` in `src/utils.ts`) by matching planned *runs* to Strava runs on the same date. Non-running workouts are `untracked` — Strava sync only stores runs.
- Dates use `Europe/Podgorica` (`tzdata` in requirements), not UTC.
- Workout sport comes from the Garmin calendar item (`sportTypeKey` / `sportType` / `activityType` / `workoutType`, normalised by `_calendar.normalize_sport`, mirrored by `normalizeSport` in `src/utils.ts`). The workout name is only a fallback when Garmin reports no sport.

## Garmin sleep & recovery history (`daily_health`)

Order inside `sync_garmin()`: personal records → today's snapshot (`garmin_metrics`) → HR zones → planned workouts → `_health.sync_health()`. Each block after records is best-effort and logs its own failure.

- One row per night, keyed by the **wake-up date** in Europe/Podgorica (`_calendar.local_today()`).
- Every run re-fetches the last 3 nights (`RECENT_NIGHTS`) — Garmin fills sleep score / HRV / readiness in late. Upsert uses `COALESCE(new, stored)`, so a field missing from a later fetch keeps its value.
- Then backfills nights **missing from the table or stored by an older `PARSER_VERSION`**, newest → oldest, up to 365 days back, capped at `BACKFILL_LIMIT` nights and ~8 s per run. `BACKFILL_LIMIT` = 10 (enabled after checking parsed nights against Garmin Connect).
- `parser_version`: bump `PARSER_VERSION` whenever a `parse_*` fix changes what is extracted. Rows from an older version are re-fetched by the backfill and fully overwritten (same-version upserts keep stored values for fields missing from the new fetch).
- One `get_sleep_data` call per night (it already carries `avgOvernightHrv`, `hrvStatus`, `restingHeartRate`, `bodyBatteryChange`); `get_hrv_data` / `get_rhr_day` only when those are missing; `get_training_readiness` (morning `AFTER_WAKEUP_RESET` score) for recent nights only.
- 429 and 401/403 stop the whole run (`StopSync`); only 429 arms the existing `ban_until` circuit breaker (`_set_ban_until`). Every other failure leaves the night unstored → retried next run. A night is stored empty **only** when Garmin answered successfully with no sleep in it (watch not worn), so the backfill moves on.
- Health tab (`HealthTab.tsx` + `src/components/HealthCharts.tsx`) requests `?days=393` (365 + 28 for the HRV norm). Hard days (`heavyDays` in `src/utils.ts`: competition dates / race names, ≥18 km or ≥100 min, interval-like names) and form (TSB from `trainingLoadSeries`) are shifted one night forward — a night follows the previous day's training. HRV, resting HR and form are separate panels on one x-axis, not a dual y-axis.

## UTMB sync notes

- `api/_utmb.py` (`sync_utmb()`) calls the public, unauthenticated API that backs utmb.world — `GET https://api.utmb.world/runners/<UTMB_RUNNER_URI>` with header `x-tenant-id: worldseries`. No API key; `UTMB_RUNNER_URI` is just the slug from the runner's profile URL. It's an underscore-prefixed helper, not its own endpoint (see function-count note above) — reached via `cron_sync.py` (hourly) or `POST /api/utmb` (manual trigger).
- This is **not** ITRA — ITRA's own site (`itra.run`) blocks server-side access with AWS WAF CAPTCHA on individual runner pages and encrypts its ranking API responses, so it isn't viable to sync from a serverless function. UTMB Index (`utmb.world`) replaced ITRA as the dashboard's source for "current performance index" and has no such protection.
- One `utmb_index_history` row per calendar day (upsert on `date`); re-running the sync same-day just updates it. `utmb_races` upserts by `utmb_uri`, UTMB's own id for a race result, so re-syncing never duplicates rows.
- Treated as non-critical in `cron_sync.py`/`sync.yml`: a UTMB sync failure is logged but does not fail the hourly cron job, unlike Strava/Garmin.
- `api/garmin_status.py` was removed to make room for `utmb.py` under the 12-function cap — it was dead code (a Garmin-ban countdown endpoint no longer called from the frontend).

## Tests & CI

- Frontend: `npm test` (vitest) — pure helpers in `src/utils.ts` and the access gate in `server/auth.ts`. `npm run build` also type-checks (`tsc -b`).
- Backend: `python -m pytest` — CTL math, stream analysis (HR histogram, GAP, best efforts), Garmin sleep parsing/backfill, gear upsert and `api/_db.py` helpers. Config in `pytest.ini`; `conftest.py` puts `api/` on the path. Install with `pip install -r requirements-dev.txt`.
- `.github/workflows/ci.yml` runs both on push/PR. `sync.yml` is unrelated (hourly cron trigger).
- Python test files must NOT live in `api/` — Vercel turns every `api/*.py` into a deployed function.

## What requires a migration

Any `ALTER TABLE` or schema change needs a new file in `migrations/` before the API change ships.
