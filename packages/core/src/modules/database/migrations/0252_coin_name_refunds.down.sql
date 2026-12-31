-- The older API works with the columns in place, so going back does not need
-- this. Without them a closed order reads as paid back: refuse while the money of
-- one still has to be sent. The lock comes before the look, so no refund can start
-- between the two.
SET LOCAL lock_timeout = '3s';
LOCK TABLE mission_control_coin_name IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM mission_control_coin_name WHERE refund_due) THEN
    RAISE EXCEPTION 'the money of a closed coin name order still has to be sent';
  END IF;
END $$;
ALTER TABLE mission_control_coin_name DROP COLUMN refund_due, DROP COLUMN refund_digest;
