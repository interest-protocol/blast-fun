-- An operator sends the refund of a boost by hand, and nothing recorded it: the
-- order stayed open, so its buyer could still be given the day that was paid
-- back. A refund now closes the order first (`refund_started_at`, and who sends it
-- in `refund_note`), then names the transaction that sent the money. Between the
-- two the money is still owed.
--
-- `mission_control_order_refund` holds those transactions for every kind of order,
-- so one transaction pays back one order, whichever they are. An order's id is its
-- gas pool reservation's, so no two kinds share one.
--
-- Runs before the API that reads it. The last rule also stops an older API
-- from turning a refunded order into a day. Lock impact: the rules are checked
-- under an exclusive lock, on a table with one row per boost order; both waits
-- are bounded, and running out of either changes nothing.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '3s';
ALTER TABLE mission_control_promoted_coin
  ADD COLUMN refund_started_at TIMESTAMPTZ,
  ADD COLUMN refund_note TEXT CHECK (length(refund_note) BETWEEN 1 AND 200),
  ADD CONSTRAINT mission_control_promoted_coin_refund_note CHECK ((refund_started_at IS NULL) = (refund_note IS NULL)),
  ADD CONSTRAINT mission_control_promoted_coin_refund_closed CHECK (refund_started_at IS NULL OR state = 'expired');

CREATE TABLE mission_control_order_refund (
  order_id UUID PRIMARY KEY,
  digest TEXT NOT NULL UNIQUE CHECK (digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  refunded_at TIMESTAMPTZ NOT NULL
);
REVOKE ALL ON TABLE mission_control_order_refund FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE mission_control_order_refund TO blast_web;
GRANT SELECT ON TABLE mission_control_order_refund TO blast_replica;
