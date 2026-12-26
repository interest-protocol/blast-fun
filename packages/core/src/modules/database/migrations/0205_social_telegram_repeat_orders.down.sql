SET LOCAL lock_timeout = '3s';

LOCK TABLE social_telegram_owner_buy IN ACCESS EXCLUSIVE MODE;

-- Never delete or merge submitted purchases to recreate the old index.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM social_telegram_owner_buy WHERE phase = 'submitted'
    GROUP BY account_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot restore one submission per account without losing order history';
  END IF;
END $$;

DROP INDEX social_telegram_owner_buy_history;
DROP INDEX social_telegram_owner_buy_submitted_digest;
DROP INDEX social_telegram_owner_buy_once;
CREATE UNIQUE INDEX social_telegram_owner_buy_once
  ON social_telegram_owner_buy (account_id) WHERE phase = 'submitted';
DROP TRIGGER telegram_owner_submission ON social_telegram_owner_buy;
DROP FUNCTION public.classify_telegram_owner_submission();
ALTER TABLE social_telegram_owner_buy DROP COLUMN repeat_order;

-- Reject new recurring approvals without rewriting any existing receipt.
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
        AND ((intent->'terms') - ARRAY['maxAmount','maxFeeBps','slippageBps','gasBudgetMist']) = '{}'::jsonb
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
        AND target_hash = sha256(convert_to('sui:mainnet:owner-auto:v2:' ||
          (intent->>'policyHash') || ':' || (intent->>'launchId') || ':' || (intent->>'coinType') || ':' ||
          (intent->'terms'->>'maxAmount') || ':' || (intent->'terms'->>'maxFeeBps') || ':' ||
          (intent->'terms'->>'slippageBps') || ':' || (intent->'terms'->>'gasBudgetMist'), 'UTF8')))
    )
  ) IS TRUE) NOT VALID;
