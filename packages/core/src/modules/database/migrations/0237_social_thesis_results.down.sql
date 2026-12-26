SET LOCAL lock_timeout = '3s';

-- 0217 has no `deleted` state. Rolling back while a thesis has one stops here and changes nothing.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM social_coin_theses WHERE state = 'deleted') THEN
    RAISE EXCEPTION 'cannot roll back while a thesis is deleted';
  END IF;
END;
$$;

DROP TABLE social_coin_thesis_reports;
DROP INDEX social_coin_theses_author_new_idx;
DROP INDEX social_coin_theses_new_idx;
ALTER TABLE social_coin_theses
  DROP CONSTRAINT social_coin_theses_ended,
  ADD CONSTRAINT social_coin_theses_check1 CHECK ((state = 'removed') = (removed_at IS NOT NULL AND removed_by IS NOT NULL)),
  DROP CONSTRAINT social_coin_theses_state_check,
  ADD CONSTRAINT social_coin_theses_state_check CHECK (state IN ('active', 'removed')),
  DROP COLUMN posted_market_cap_usd,
  DROP COLUMN posted_price_usd;
