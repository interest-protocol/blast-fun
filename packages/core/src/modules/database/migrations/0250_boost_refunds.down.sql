-- The older API works with the columns in place, so going back does not need
-- this. It forgets which orders were refunded: refuse while there is one.
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM mission_control_promoted_coin WHERE refunded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a refunded boost would be open again';
  END IF;
END $$;
ALTER TABLE mission_control_promoted_coin DROP COLUMN refunded_at, DROP COLUMN refund_note;
