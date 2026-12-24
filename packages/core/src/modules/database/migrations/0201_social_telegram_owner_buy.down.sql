SET LOCAL lock_timeout = '3s';

LOCK TABLE social_telegram_owner_buy IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_telegram_owner_buy WHERE phase IN ('prepared', 'submitted')) THEN
    RAISE EXCEPTION 'Cannot remove the record of an issued or submitted trade review';
  END IF;
END $$;
DROP TABLE social_telegram_owner_buy;
