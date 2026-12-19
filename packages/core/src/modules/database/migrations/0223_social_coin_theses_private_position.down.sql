SET LOCAL lock_timeout = '3s';

-- 0217's columns can't hold a thesis without a position or without an eligibility, and neither
-- can be filled in. Rolling back while one exists stops here and changes nothing.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_coin_theses WHERE balance_atoms IS NULL OR eligibility IS NULL) THEN
    RAISE EXCEPTION 'cannot roll back while a thesis has no position or no eligibility';
  END IF;
END;
$$;

ALTER TABLE social_coin_theses
  DROP CONSTRAINT social_coin_theses_position_whole,
  DROP CONSTRAINT social_coin_theses_position_absent,
  DROP CONSTRAINT social_coin_theses_position_eligibility,
  ALTER COLUMN eligibility SET NOT NULL,
  ALTER COLUMN wallets_digest SET NOT NULL,
  ALTER COLUMN as_of_checkpoint SET NOT NULL,
  ALTER COLUMN as_of_ms SET NOT NULL,
  ALTER COLUMN balance_atoms SET NOT NULL,
  ALTER COLUMN decimals SET NOT NULL;
