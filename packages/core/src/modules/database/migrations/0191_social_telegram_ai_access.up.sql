SET LOCAL lock_timeout = '3s';

-- One trial per account AND per Telegram user across bots. A paid user can
-- choose a model without starting a trial. The trial model is always Haiku.
CREATE TABLE social_telegram_ai_access (
  account_id UUID PRIMARY KEY REFERENCES social_accounts (account_id),
  trial_telegram_id TEXT UNIQUE CHECK (trial_telegram_id ~ '^[1-9][0-9]{0,15}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  paid_model TEXT NOT NULL DEFAULT 'haiku' CHECK (paid_model IN ('haiku', 'deepseek'))
);

-- Only an independently verified payment may add prepaid credit. The
-- buffer is part of the user's funds and never a fee or model surcharge.
CREATE TABLE social_telegram_ai_credits (
  payment_id TEXT PRIMARY KEY CHECK (payment_id ~ '^[A-Za-z0-9_.:-]{1,192}$'),
  account_id UUID NOT NULL REFERENCES social_accounts (account_id),
  amount_usd NUMERIC NOT NULL CHECK (amount_usd > 0 AND amount_usd < 'Infinity'::numeric),
  buffer_bps INTEGER NOT NULL DEFAULT 1000 CHECK (buffer_bps BETWEEN 0 AND 10000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX social_telegram_ai_credits_account ON social_telegram_ai_credits (account_id);

-- A verified operator releases a payment's buffer after reconciliation.
-- No amount is entered and the original credit remains unchanged.
CREATE TABLE social_telegram_ai_releases (
  payment_id TEXT PRIMARY KEY REFERENCES social_telegram_ai_credits (payment_id),
  released_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);

-- Append-only holds and receipts. Persist the original tariff and hold even
-- if a payment arrives, the user disconnects or a future hold size changes.
CREATE TABLE social_telegram_ai_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES social_accounts (account_id),
  bot_id TEXT NOT NULL CHECK (bot_id ~ '^[1-9][0-9]{0,15}$'),
  grant_id UUID NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('trial', 'paid')),
  model TEXT NOT NULL CHECK (model IN ('haiku', 'deepseek') AND (plan = 'paid' OR model = 'haiku')),
  held_tokens INTEGER GENERATED ALWAYS AS (CASE WHEN plan = 'trial' THEN 4096 ELSE 0 END) STORED,
  held_usd NUMERIC GENERATED ALWAYS AS (CASE WHEN plan = 'paid' THEN 0.001 ELSE 0 END) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX social_telegram_ai_reservations_account ON social_telegram_ai_reservations (account_id);

CREATE TABLE social_telegram_ai_usage (
  reservation_id UUID PRIMARY KEY REFERENCES social_telegram_ai_reservations (id),
  generation_id TEXT UNIQUE CHECK (generation_id ~ '^[A-Za-z0-9_-]{1,192}$'),
  tokens BIGINT NOT NULL,
  cost_usd NUMERIC NOT NULL CHECK (cost_usd >= 0 AND cost_usd < 'Infinity'::numeric),
  settled_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  -- NULL generation means verified nonbillable, never an unknown outcome.
  CHECK ((generation_id IS NULL AND tokens = 0 AND cost_usd = 0)
      OR (generation_id IS NOT NULL AND tokens > 0))
);

-- Like 0159, allow parallel disposable databases to create this cluster
-- capability. Never grant it to a runtime login in the application migration.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'blast_telegram_payment') THEN
    BEGIN CREATE ROLE blast_telegram_payment NOLOGIN;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
    END;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'blast_telegram_payment'
    AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member = 'blast_telegram_payment'::regrole)
    OR pg_has_role('blast_web', 'blast_telegram_payment', 'MEMBER') THEN
    RAISE EXCEPTION 'Telegram payment role must be a restricted NOLOGIN capability';
  END IF;
END $$;

REVOKE ALL ON TABLE social_telegram_ai_access, social_telegram_ai_credits, social_telegram_ai_releases,
  social_telegram_ai_reservations, social_telegram_ai_usage FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO blast_telegram_payment;
GRANT INSERT (payment_id, account_id, amount_usd, buffer_bps), SELECT
  ON TABLE social_telegram_ai_credits TO blast_telegram_payment;
GRANT INSERT (payment_id), SELECT ON TABLE social_telegram_ai_releases TO blast_telegram_payment;
GRANT SELECT (payment_id, account_id, amount_usd, buffer_bps) ON TABLE social_telegram_ai_credits TO blast_web;
GRANT SELECT (payment_id) ON TABLE social_telegram_ai_releases TO blast_web;
GRANT SELECT, INSERT (account_id, trial_telegram_id, paid_model), UPDATE (paid_model)
  ON TABLE social_telegram_ai_access TO blast_web;
GRANT SELECT, INSERT (account_id, bot_id, grant_id, plan, model)
  ON TABLE social_telegram_ai_reservations TO blast_web;
GRANT SELECT, INSERT (reservation_id, generation_id, tokens, cost_usd)
  ON TABLE social_telegram_ai_usage TO blast_web;
