-- An operator sends the refund of a boost by hand, and nothing recorded it: the
-- order stayed open, so its buyer could still be given the day that was paid
-- back. A refunded order is closed, as a coin name's is (0220).
--
-- Runs before the API that reads it. The second rule also stops an older API
-- from turning a refunded order into a day. Lock impact: the table holds one row
-- per boost order, so checking it takes no time.
SET LOCAL lock_timeout = '3s';
ALTER TABLE mission_control_promoted_coin
  ADD COLUMN refunded_at TIMESTAMPTZ,
  ADD COLUMN refund_note TEXT CHECK (length(refund_note) BETWEEN 1 AND 200),
  ADD CONSTRAINT mission_control_promoted_coin_refund_note CHECK ((refunded_at IS NULL) = (refund_note IS NULL)),
  ADD CONSTRAINT mission_control_promoted_coin_refund_closed CHECK (refunded_at IS NULL OR state = 'expired');
