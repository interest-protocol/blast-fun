-- The older API works with these in place, so going back does not need this. It
-- forgets which orders were refunded and with which transactions, which could pay
-- one twice: refuse while there is one. The locks come before the look, so no
-- refund can start between the two.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '3s';
LOCK TABLE mission_control_promoted_coin, mission_control_coin_name, mission_control_order_refund IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM mission_control_promoted_coin WHERE refund_started_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM mission_control_coin_name WHERE refund_announced)
    OR EXISTS (SELECT 1 FROM mission_control_order_refund) THEN
    RAISE EXCEPTION 'a refunded order would be forgotten';
  END IF;
END $$;
DROP TABLE mission_control_order_refund;
DROP FUNCTION mission_control_keep_order_refunds();
ALTER TABLE mission_control_coin_name DROP COLUMN refund_announced;
ALTER TABLE mission_control_promoted_coin DROP COLUMN refund_started_at, DROP COLUMN refund_note;
