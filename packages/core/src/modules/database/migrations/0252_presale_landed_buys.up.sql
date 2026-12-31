-- The pass that runs every minute (`settle-unanswered-buys.ts`) also records presale buys that landed while every place
-- to record them was taken. Without this index it would read every sponsored transaction each minute.
--
-- Runs before the API that reads through it. On a table in use, build the index by hand first, which blocks nobody:
--   CREATE INDEX CONCURRENTLY presale_sponsor_reservations_landed_buys
--     ON presale_sponsor_reservations (submitted_at) WHERE intent = 'commit' AND state = 'executed';
-- The runner wraps a migration in a transaction, where that is not allowed. A plain build holds up every sponsored send,
-- so this refuses on a table that is not small, and also when a build by hand was cut short.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';
DO $$
DECLARE
  finished boolean := (SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass('presale_sponsor_reservations_landed_buys'));
BEGIN
  IF finished IS FALSE THEN
    RAISE EXCEPTION 'presale_sponsor_reservations_landed_buys is unfinished: drop it with DROP INDEX CONCURRENTLY and build it again';
  ELSIF finished IS NULL AND (SELECT count(*) FROM (SELECT 1 FROM presale_sponsor_reservations LIMIT 5001) AS few) > 5000 THEN
    RAISE EXCEPTION 'build presale_sponsor_reservations_landed_buys with CREATE INDEX CONCURRENTLY first (see this file)';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS presale_sponsor_reservations_landed_buys
  ON presale_sponsor_reservations (submitted_at)
  WHERE intent = 'commit' AND state = 'executed';
