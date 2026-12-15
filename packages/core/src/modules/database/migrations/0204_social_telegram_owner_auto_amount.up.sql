SET LOCAL lock_timeout = '3s';

-- 0201 left the intent constraint unnamed. Resolve that exact check rather
-- than relying on the database-generated suffix. Never rewrite past approvals.
LOCK TABLE social_telegram_owner_buy IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE
  old_check NAME;
BEGIN
  SELECT conname INTO STRICT old_check
  FROM pg_constraint
  WHERE conrelid = 'social_telegram_owner_buy'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%slippageBps%'
    AND pg_get_constraintdef(oid) LIKE '%0.001%';
  EXECUTE format('ALTER TABLE social_telegram_owner_buy DROP CONSTRAINT %I', old_check);
END $$;

-- The web hash remains SHA-256 of the compact JSON array of canonical IDs.
-- Auto requires its own amount-specific hash. Keep the existing unique
-- submission and review digest indexes across every scope.
ALTER TABLE social_telegram_owner_buy
  ADD CONSTRAINT social_telegram_owner_buy_amount_scope CHECK (intent IS NULL OR (
    jsonb_typeof(intent) = 'object'
    AND intent @> jsonb_build_object('id', id::text, 'walletAddress', wallet_address,
      'approved', true, 'slippageBps', 50)
    AND (intent->>'launchId') ~ '^0x[0-9a-f]{64}$'
    AND (intent->>'coinType') ~ '^0x[0-9a-f]{64}::[A-Za-z_][A-Za-z_0-9]{0,127}::[A-Za-z_][A-Za-z_0-9]{0,127}$'
    AND (
      (intent @> '{"amount":"0.001"}'::jsonb
        AND target_hash = sha256(convert_to(
          '["' || (intent->>'launchId') || '","' || (intent->>'coinType') || '"]', 'UTF8')))
      OR
      (intent->'amount' IN ('"0.001"'::jsonb, '"0.01"'::jsonb)
        AND (intent->>'coinType') LIKE '%::BLASTY'
        AND target_hash = sha256(convert_to('sui:mainnet:owner-auto:' || (intent->>'amount') ||
          ':' || (intent->>'launchId') || ':' || (intent->>'coinType'), 'UTF8')))
    )
  ) IS TRUE) NOT VALID;
