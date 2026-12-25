-- A wallet whose last buy of a sale was sent and never got its answer may not
-- pay for the same sale again while the first can still land (`unansweredBuys`,
-- on every sponsored presale buy), and one pass a minute asks Sui about such
-- buys (`settle-unanswered-buys.ts`). Without this index both would scan every
-- sponsored transaction. With it, both read only the buys still open.
--
-- Runs before the API that reads through it. Lock impact: plain CREATE INDEX,
-- since the runner wraps each migration in a transaction. It holds a SHARE lock
-- on presale_sponsor_reservations while it builds, so sponsored sends wait: for
-- at most 5 seconds, then it stops by itself and changes nothing. If it stops,
-- build the same index by hand with CREATE INDEX CONCURRENTLY and run the
-- migrations again; drop the index first if that build was cut short, because
-- IF NOT EXISTS also accepts an unfinished one.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '5s';
CREATE INDEX IF NOT EXISTS presale_sponsor_reservations_unanswered_buys
  ON presale_sponsor_reservations (sender, presale_id)
  WHERE intent = 'commit' AND state IN ('submitted', 'unconfirmed');
