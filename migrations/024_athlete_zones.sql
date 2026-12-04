-- Training zones set by the athlete (e.g. copied from TrainingPeaks). One row
-- (id = 1). When present, its HR bounds win over Garmin's zones and the
-- LTHR-derived ones (api/_zones.py resolve_zones); pace and power zones are
-- shown as reference. Edited from the Efficiency tab (PUT /api/garmin_metrics?zones=1).
--
-- Bounds are the exclusive upper limits of every zone but the last:
--   hr_bounds     bpm, ascending       (5 zones → 4 bounds)
--   pace_bounds   sec/km, descending   (slower → faster; 7 zones → 6 bounds)
--   power_bounds  W, ascending         (6 zones → 5 bounds)
-- *_labels hold one name per zone.
CREATE TABLE IF NOT EXISTS athlete_zones (
    id                 INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    source             TEXT,
    lthr               INT,
    hr_bounds          JSONB NOT NULL,
    hr_labels          JSONB,
    threshold_pace_sec INT,
    pace_bounds        JSONB,
    pace_labels        JSONB,
    threshold_power_w  INT,
    power_bounds       JSONB,
    power_labels       JSONB,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- TrainingPeaks zones, December 2026: LTHR 173, threshold pace 4:53/km, threshold power 342 W.
INSERT INTO athlete_zones (id, source, lthr, hr_bounds, hr_labels,
                           threshold_pace_sec, pace_bounds, pace_labels,
                           threshold_power_w, power_bounds, power_labels)
VALUES (1, 'TrainingPeaks', 173,
        '[140, 157, 171, 183]',
        '["Recovery", "Endurance", "Steady state", "Tempo", "Interval"]',
        293,
        '[402, 362, 310, 293, 284, 263]',
        '["Z1", "Z2", "Z3", "Z4", "Z5a", "Z5b", "Z5c"]',
        342,
        '[191, 260, 311, 362, 414]',
        '["Z1", "Z2", "Z3", "Z4", "Z5", "Z6"]')
ON CONFLICT (id) DO NOTHING;
