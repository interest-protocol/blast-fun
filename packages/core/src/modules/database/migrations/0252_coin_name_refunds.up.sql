-- A paid coin name that was lost is refunded by hand, and the order was closed
-- only once the money was sent: until then it could still become a name. Now an
-- operator can close it first. `refund_due` says that the money of a closed order
-- still has to be sent, and `refund_digest` names the transaction that sent it,
-- one for each order. `refunded_at` closes an order, as before (0220), so an older
-- API never gives a closed one its name, and a refund it records is not due.
--
-- Runs before the API that reads it. Lock impact: the rules are checked under an
-- exclusive lock, on a table with one row per name order; both waits are bounded,
-- and running out of either changes nothing.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '3s';
ALTER TABLE mission_control_coin_name
  ADD COLUMN refund_due BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN refund_digest TEXT UNIQUE CHECK (refund_digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  ADD CONSTRAINT mission_control_coin_name_refund_due CHECK (NOT refund_due OR (refunded_at IS NOT NULL AND refund_digest IS NULL)),
  ADD CONSTRAINT mission_control_coin_name_refund_digest CHECK (refund_digest IS NULL OR refunded_at IS NOT NULL);
