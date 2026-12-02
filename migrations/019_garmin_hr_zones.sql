-- Heart-rate zone bounds from Garmin (/biometric-service/heartRateZones),
-- e.g. {"bounds": [146, 155, 163, 172], "sport": "RUNNING", "method": "LACTATE_THRESHOLD"}.
-- NULL → stats.py derives zones from lt_hr. See api/_zones.py.
ALTER TABLE garmin_metrics
    ADD COLUMN IF NOT EXISTS hr_zones JSONB;
