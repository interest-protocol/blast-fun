SET LOCAL lock_timeout = '3s';

LOCK TABLE social_telegram_owner_buy IN ACCESS EXCLUSIVE MODE;

-- Preserve every v1/v2 approval byte-for-byte. Only explicit boolean true
-- accepts the new hash. Existing prepared digest uniqueness remains global.
ALTER TABLE social_telegram_owner_buy
  DROP CONSTRAINT social_telegram_owner_buy_amount_scope,
  ADD CONSTRAINT social_telegram_owner_buy_amount_scope CHECK (intent IS NULL OR (
    jsonb_typeof(intent) = 'object'
    AND intent @> jsonb_build_object('id', id::text, 'walletAddress', wallet_address, 'approved', true)
    AND (intent->>'launchId') ~ '^0x[0-9a-f]{64}$'
    AND (intent->>'coinType') ~ '^0x[0-9a-f]{64}::[A-Za-z_][A-Za-z_0-9]{0,127}::[A-Za-z_][A-Za-z_0-9]{0,127}$'
    AND jsonb_typeof(intent->'amount') = 'string'
    AND (
      (NOT (intent ? 'terms' OR intent ? 'policyHash')
        AND intent @> '{"amount":"0.001","slippageBps":50}'::jsonb
        AND (
          target_hash = sha256(convert_to(
            '["' || (intent->>'launchId') || '","' || (intent->>'coinType') || '"]', 'UTF8'))
          OR ((intent->>'coinType') LIKE '%::BLASTY'
            AND target_hash = sha256(convert_to('sui:mainnet:owner-auto:0.001:' ||
              (intent->>'launchId') || ':' || (intent->>'coinType'), 'UTF8')))
        ))
      OR
      (jsonb_typeof(intent->'terms') = 'object'
        AND ((intent->'terms') - ARRAY['maxAmount','maxFeeBps','slippageBps','gasBudgetMist','repeat']) = '{}'::jsonb
        AND (NOT (intent->'terms' ? 'repeat') OR intent->'terms'->'repeat' = 'true'::jsonb)
        AND jsonb_typeof(intent->'policyHash') = 'string'
        AND (intent->>'policyHash') ~ '^[0-9a-f]{64}$'
        AND jsonb_typeof(intent->'terms'->'maxAmount') = 'string'
        AND jsonb_typeof(intent->'terms'->'gasBudgetMist') = 'string'
        AND jsonb_typeof(intent->'terms'->'maxFeeBps') = 'number'
        AND jsonb_typeof(intent->'terms'->'slippageBps') = 'number'
        AND intent->'slippageBps' = intent->'terms'->'slippageBps'
        AND CASE WHEN
          (intent->>'amount') ~ '^([1-9][0-9]{0,10}|(0|[1-9][0-9]{0,10})[.][0-9]{0,8}[1-9])$'
          AND (intent->'terms'->>'maxAmount') ~ '^([1-9][0-9]{0,10}|(0|[1-9][0-9]{0,10})[.][0-9]{0,8}[1-9])$'
          AND (intent->'terms'->>'gasBudgetMist') ~ '^[1-9][0-9]{0,19}$'
          AND (intent->'terms'->>'maxFeeBps') ~ '^[1-9][0-9]{0,4}$'
          AND (intent->'terms'->>'slippageBps') ~ '^[1-9][0-9]{0,3}$'
        THEN
          (intent->>'amount')::numeric <= (intent->'terms'->>'maxAmount')::numeric
          AND (intent->'terms'->>'maxAmount')::numeric * 1000000000 <= 18446744073709551615
          AND (intent->'terms'->>'gasBudgetMist')::numeric <= 18446744073709551615
          AND (intent->'terms'->>'maxFeeBps')::integer <= 10000
          AND (intent->'terms'->>'slippageBps')::integer <= 1000
        ELSE false END
        AND target_hash = sha256(convert_to(
          CASE WHEN intent->'terms'->'repeat' = 'true'::jsonb THEN 'sui:mainnet:owner-auto:v3:repeat=true:'
               ELSE 'sui:mainnet:owner-auto:v2:' END ||
          (intent->>'policyHash') || ':' || (intent->>'launchId') || ':' || (intent->>'coinType') || ':' ||
          (intent->'terms'->>'maxAmount') || ':' || (intent->'terms'->>'maxFeeBps') || ':' ||
          (intent->'terms'->>'slippageBps') || ':' || (intent->'terms'->>'gasBudgetMist'), 'UTF8')))
    )
  ) IS TRUE) NOT VALID;

-- The runtime cannot write this flag. Derive it from the exact immutable
-- preparation, never from a caller's assertion at submission time.
ALTER TABLE social_telegram_owner_buy
  ADD COLUMN repeat_order BOOLEAN NOT NULL DEFAULT false;

CREATE FUNCTION public.classify_telegram_owner_submission() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  SELECT COALESCE(b.intent->'terms'->'repeat' = 'true'::jsonb, false)
  INTO STRICT NEW.repeat_order
  FROM public.social_telegram_owner_buy b
  JOIN public.social_telegram_owner_buy r
    ON r.id = b.id AND r.phase = 'requested' AND r.account_id = b.account_id
    AND r.grant_id = b.grant_id AND r.bot_id = b.bot_id
    AND r.owner_hash = b.owner_hash AND r.wallet_address = b.wallet_address
    AND r.target_hash = b.target_hash
  WHERE b.id = NEW.id AND b.phase = 'prepared' AND b.digest = NEW.digest
    AND b.account_id = NEW.account_id AND b.grant_id = NEW.grant_id
    AND b.bot_id = NEW.bot_id AND b.owner_hash = NEW.owner_hash
    AND b.wallet_address = NEW.wallet_address AND b.target_hash = NEW.target_hash;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.classify_telegram_owner_submission() FROM PUBLIC;
CREATE TRIGGER telegram_owner_submission BEFORE INSERT ON social_telegram_owner_buy
  FOR EACH ROW WHEN (NEW.phase = 'submitted')
  EXECUTE FUNCTION public.classify_telegram_owner_submission();

DROP INDEX social_telegram_owner_buy_once;
CREATE UNIQUE INDEX social_telegram_owner_buy_once
  ON social_telegram_owner_buy (account_id) WHERE phase = 'submitted' AND NOT repeat_order;
CREATE UNIQUE INDEX social_telegram_owner_buy_submitted_digest
  ON social_telegram_owner_buy (digest) WHERE phase = 'submitted';
CREATE INDEX social_telegram_owner_buy_history
  ON social_telegram_owner_buy (account_id, grant_id, created_at DESC, id DESC)
  WHERE phase = 'submitted';
