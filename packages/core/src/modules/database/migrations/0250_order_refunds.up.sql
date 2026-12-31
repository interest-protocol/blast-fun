-- An operator sends the refund of a boost or a coin name by hand. Nothing recorded
-- it for a boost, and a coin name was marked only once the money was sent: until
-- then the order stayed open, so its buyer could still be given what was paid back.
-- A refund now closes the order first, then names the transaction that sent the
-- money. Between the two the money is still owed.
--
-- A boost is closed by `refund_started_at`, with who sends the money in
-- `refund_note`. Its last rule also stops an older API from turning a closed order
-- into a day. A coin name is closed by `refunded_at`, as before (0220), which older
-- APIs respect; `refund_announced` says that it was closed before its money was sent.
--
-- `mission_control_order_refund` holds the transactions of both, so one transaction
-- pays back one order, whichever it is. An order's id is its gas pool
-- reservation's, so no boost and coin name share one.
--
-- Runs before the API that reads it. Lock impact: the rules are checked under an
-- exclusive lock, on two tables with one row per order; both waits are bounded, and
-- running out of either changes nothing.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '3s';
ALTER TABLE mission_control_promoted_coin
  ADD COLUMN refund_started_at TIMESTAMPTZ,
  ADD COLUMN refund_note TEXT CHECK (length(refund_note) BETWEEN 1 AND 200),
  ADD CONSTRAINT mission_control_promoted_coin_refund_note CHECK ((refund_started_at IS NULL) = (refund_note IS NULL)),
  ADD CONSTRAINT mission_control_promoted_coin_refund_closed CHECK (refund_started_at IS NULL OR state = 'expired');
ALTER TABLE mission_control_coin_name
  ADD COLUMN refund_announced BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT mission_control_coin_name_refund_announced CHECK (NOT refund_announced OR refunded_at IS NOT NULL);

CREATE TABLE mission_control_order_refund (
  order_id UUID PRIMARY KEY,
  digest TEXT NOT NULL UNIQUE CHECK (digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  recorded_at TIMESTAMPTZ NOT NULL
);
REVOKE ALL ON TABLE mission_control_order_refund FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE mission_control_order_refund TO blast_web;
GRANT SELECT ON TABLE mission_control_order_refund TO blast_replica;
