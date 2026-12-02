-- Stream-derived metrics, filled gradually by api/_streams.py.
-- hr_hist_sec[i] = moving seconds at (hr_hist_min + i) bpm — zones are applied
-- on the client so boundaries can change without re-fetching streams.
ALTER TABLE activities
    ADD COLUMN IF NOT EXISTS hr_hist_min        SMALLINT,
    ADD COLUMN IF NOT EXISTS hr_hist_sec        INTEGER[],
    ADD COLUMN IF NOT EXISTS gap_sec_per_km     REAL,
    ADD COLUMN IF NOT EXISTS streams_fetched_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS activities_streams_pending_idx
    ON activities (date DESC) WHERE streams_fetched_at IS NULL;
