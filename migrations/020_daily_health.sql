-- Per-night sleep / recovery history from Garmin (garmin_metrics keeps only "today").
-- One row per night, keyed by the wake-up date in Europe/Podgorica.
CREATE TABLE IF NOT EXISTS daily_health (
    date                 DATE PRIMARY KEY,
    sleep_score          SMALLINT,
    sleep_sec            INTEGER,
    deep_sec             INTEGER,
    light_sec            INTEGER,
    rem_sec              INTEGER,
    awake_sec            INTEGER,
    sleep_start          TIMESTAMP,   -- local wall-clock time, no zone
    sleep_end            TIMESTAMP,
    hrv_avg              REAL,
    hrv_status           TEXT,
    resting_hr           SMALLINT,
    avg_sleep_stress     REAL,
    respiration_avg      REAL,
    body_battery_charged SMALLINT,
    training_readiness   SMALLINT,
    synced_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
