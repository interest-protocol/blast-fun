-- A wallet whose last buy of a sale was sent and never got its answer may not
-- pay for the same sale again while the first can still land (`unansweredBuys`,
-- on every sponsored presale buy), and one pass a minute asks Sui about such
-- buys (`settle-unanswered-buys.ts`). Without this index both would scan every
-- sponsored transaction. With it, both read only the buys still open.
--
-- Lock impact: plain CREATE INDEX, since the runner wraps each migration in a
-- transaction. It holds a SHARE lock on presale_sponsor_reservations while it
-- builds, so sponsored sends wait; the build reads the table once and stores
-- almost none of its rows. Additive: code before and after it runs unchanged.
CREATE INDEX presale_sponsor_reservations_unanswered_buys
  ON presale_sponsor_reservations (sender, presale_id)
  WHERE intent = 'commit' AND state IN ('submitted', 'unconfirmed');
