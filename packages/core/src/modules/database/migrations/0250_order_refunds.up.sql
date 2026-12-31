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
-- reservation's, so no boost and coin name share one. `record_id` is new with every
-- correction, so a late repeat of an older one can't undo it. In a row without a
-- transaction it is instead the claim of the one operator, named in the order's note,
-- who has taken on sending the money: only that claim settles the refund, and no answer
-- shows it. `rejected` keeps for good each transaction that turned out to be another
-- order's. Without the two a second operator could settle the refund with some other
-- payment and open it again while the first still sends. Emptying the table is refused
-- while it holds a refund: a reset script from before it would.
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
  digest TEXT UNIQUE CHECK (digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  record_id UUID NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  rejected TEXT[] NOT NULL DEFAULT '{}'
);
CREATE FUNCTION mission_control_keep_order_refunds() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.mission_control_order_refund) THEN
    RAISE EXCEPTION 'the transactions that paid orders back are kept' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION mission_control_keep_order_refunds() FROM PUBLIC;
CREATE TRIGGER mission_control_order_refund_no_truncate
  BEFORE TRUNCATE ON mission_control_order_refund
  FOR EACH STATEMENT EXECUTE FUNCTION mission_control_keep_order_refunds();
REVOKE ALL ON TABLE mission_control_order_refund FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE mission_control_order_refund TO blast_web;
GRANT SELECT ON TABLE mission_control_order_refund TO blast_replica;
