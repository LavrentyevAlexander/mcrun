-- Training analytics (Load / Efficiency / Habits / Performance tabs).
-- From the Strava activity list (filled by every sync; a full resync backfills):
--   start_local  local wall-clock start (run-time heatmap)
--   avg_cadence  steps per minute (Strava reports one foot; stored doubled)
--   start_lat/lng where the run started (weather lookup)
-- From open-meteo (api/_weather.py): temp_c = air temperature at mid-run.
-- From Strava streams (api/_streams.py, STREAMS_VERSION 3):
--   hr_hist_m[i]  grade-adjusted metres run at (hr_hist_min + i) bpm,
--                 parallel to hr_hist_sec → pace at any HR band
--   hr_drift_pct  aerobic decoupling (Pa:HR), first vs second half
--   efforts       {"400": sec, "800": sec, …, "42195": sec} best efforts
ALTER TABLE activities
    ADD COLUMN IF NOT EXISTS start_local        TIMESTAMP,
    ADD COLUMN IF NOT EXISTS avg_cadence        REAL,
    ADD COLUMN IF NOT EXISTS start_lat          REAL,
    ADD COLUMN IF NOT EXISTS start_lng          REAL,
    ADD COLUMN IF NOT EXISTS temp_c             REAL,
    ADD COLUMN IF NOT EXISTS weather_fetched_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS hr_hist_m          REAL[],
    ADD COLUMN IF NOT EXISTS hr_drift_pct       REAL,
    ADD COLUMN IF NOT EXISTS efforts            JSONB;
