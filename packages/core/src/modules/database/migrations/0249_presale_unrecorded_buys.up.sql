-- Presale buys nobody finishes. One pass a minute on each API server
-- (`settle-unanswered-buys.ts`) looks for two more kinds of them:
--
-- - Sponsored buys of the last week that landed and have no outcome, so they
--   count for nobody.
-- - Buys that were sent and are `expired` without a proof. Before #1913 the
--   time that went by could expire one, and it may have landed.
--   `never_runs_at` is that proof, and when a node gave it: Sui doesn't have
--   the transaction and is past the epochs it was signed for. It is kept here,
--   so that a server that stops halfway doesn't lose it.
--
-- Without the indexes each pass would scan every sponsored transaction.
--
-- Runs before the API that reads through it; the API before it keeps working.
-- On a live database build the indexes by hand first, so no sponsored send
-- waits:
--   CREATE INDEX CONCURRENTLY presale_sponsor_reservations_executed_buys ...
--   CREATE INDEX CONCURRENTLY presale_sponsor_reservations_expired_buys ...
-- with the columns and WHERE below, and check that pg_index says `indisvalid`.
-- Drop one and build it again if not, because IF NOT EXISTS also accepts an
-- unfinished one. Then this migration only adds the column.
--
-- Lock impact without that: plain CREATE INDEX, since the runner wraps each
-- migration in a transaction. It holds a SHARE lock on
-- presale_sponsor_reservations while it builds, for at most 5 seconds each,
-- then it stops by itself and changes nothing. The column comes last, because
-- it takes the table for itself until the transaction ends. It writes no row.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';
CREATE INDEX IF NOT EXISTS presale_sponsor_reservations_executed_buys
  ON presale_sponsor_reservations (completed_at)
  WHERE intent = 'commit' AND state = 'executed' AND effects_status = 'success';
CREATE INDEX IF NOT EXISTS presale_sponsor_reservations_expired_buys
  ON presale_sponsor_reservations (expires_at)
  WHERE intent = 'commit' AND state = 'expired' AND submitted_at IS NOT NULL;
ALTER TABLE presale_sponsor_reservations ADD COLUMN never_runs_at TIMESTAMPTZ;
