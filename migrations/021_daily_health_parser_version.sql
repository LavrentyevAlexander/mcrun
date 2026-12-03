-- Which version of api/_health.py's parser produced each row. Rows from an older
-- version are re-fetched (and overwritten) by the backfill after a parser fix.
-- Existing rows (none yet in prod) count as version 1.
ALTER TABLE daily_health ADD COLUMN IF NOT EXISTS parser_version SMALLINT NOT NULL DEFAULT 1;
