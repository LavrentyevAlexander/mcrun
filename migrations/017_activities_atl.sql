-- Acute Training Load (7-day fatigue), stored alongside fitness_score (CTL).
-- Form (TSB) = fitness_score - atl_score, derived on the client.
ALTER TABLE activities
    ADD COLUMN IF NOT EXISTS atl_score FLOAT;
