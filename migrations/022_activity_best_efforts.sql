-- Fastest 1 km / 5 km / 10 km / half-marathon segment of each run, from Strava
-- streams (api/_streams.py best_efforts), plus which analysis version produced
-- the row so older rows get re-processed when the analysis gains outputs.
ALTER TABLE activities
    ADD COLUMN IF NOT EXISTS best_1k_sec     REAL,
    ADD COLUMN IF NOT EXISTS best_5k_sec     REAL,
    ADD COLUMN IF NOT EXISTS best_10k_sec    REAL,
    ADD COLUMN IF NOT EXISTS best_hm_sec     REAL,
    ADD COLUMN IF NOT EXISTS streams_version SMALLINT NOT NULL DEFAULT 0;

-- Rows already analysed carry version 1 (HR histogram + GAP, no best efforts).
UPDATE activities SET streams_version = 1
WHERE streams_fetched_at IS NOT NULL AND streams_version = 0;
