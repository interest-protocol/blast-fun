-- The pass that runs every minute (`settle-unanswered-buys.ts`) also records presale buys that landed while every place
-- to record them was taken. Without this index it would read every sponsored transaction each minute.
--
-- Runs before the API that reads through it. On a table in use, build the index by hand first, which blocks nobody:
--   CREATE INDEX CONCURRENTLY presale_sponsor_reservations_landed_buys
--     ON presale_sponsor_reservations (completed_at) WHERE intent = 'commit' AND state = 'executed';
-- The runner wraps a migration in a transaction, where that is not allowed. A plain build holds up every sponsored send,
-- so this takes an index that is there only when it is finished and the right one, touches the table no more then, and
-- refuses to build one on a table that is not small.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';
DO $$
DECLARE
  there regclass := to_regclass('presale_sponsor_reservations_landed_buys');
BEGIN
  IF there IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_index
       WHERE indexrelid = there AND indrelid = 'presale_sponsor_reservations'::regclass AND indisvalid AND indisready AND NOT indisunique
         AND pg_get_indexdef(indexrelid) LIKE '% USING btree (completed_at) WHERE %'
         AND pg_get_expr(indpred, indrelid) = '((intent = ''commit''::text) AND (state = ''executed''::text))'
    ) THEN
      RAISE EXCEPTION 'presale_sponsor_reservations_landed_buys is unfinished or another index: drop it with DROP INDEX CONCURRENTLY and build it again (see this file)';
    END IF;
  ELSIF (SELECT count(*) FROM (SELECT 1 FROM presale_sponsor_reservations LIMIT 5001) AS few) > 5000 THEN
    RAISE EXCEPTION 'build presale_sponsor_reservations_landed_buys with CREATE INDEX CONCURRENTLY first (see this file)';
  ELSE
    CREATE INDEX presale_sponsor_reservations_landed_buys
      ON presale_sponsor_reservations (completed_at)
      WHERE intent = 'commit' AND state = 'executed';
  END IF;
END $$;
