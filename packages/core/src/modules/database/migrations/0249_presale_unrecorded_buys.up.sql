-- A sponsored presale buy that landed counts for its account only once its
-- outcome is recorded. When that failed, nobody tried again. One pass a minute
-- on each API server now looks for such buys of the last week
-- (`settle-unanswered-buys.ts`). Without this index it would scan every
-- sponsored transaction. With it, it reads only that week's executed buys.
--
-- Runs before the API that reads through it. On a live database build it by
-- hand first, so no sponsored send waits:
--   CREATE INDEX CONCURRENTLY presale_sponsor_reservations_executed_buys ...
-- with the columns and WHERE below, and check that pg_index says `indisvalid`.
-- Drop it and build again if not, because IF NOT EXISTS also accepts an
-- unfinished one. Then this migration changes nothing and only records itself.
--
-- Lock impact without that: plain CREATE INDEX, since the runner wraps each
-- migration in a transaction. It holds a SHARE lock on
-- presale_sponsor_reservations while it builds, for at most 5 seconds, then it
-- stops by itself and changes nothing.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';
CREATE INDEX IF NOT EXISTS presale_sponsor_reservations_executed_buys
  ON presale_sponsor_reservations (completed_at)
  WHERE intent = 'commit' AND state = 'executed' AND effects_status = 'success';
