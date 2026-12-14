SET LOCAL lock_timeout = '3s';

-- Each opt-in authorizes a particular existing Privy Sui wallet. A fresh
-- activation ID invalidates old confirmation buttons even on the same grant.
CREATE TABLE social_telegram_wallets (
  bot_id TEXT NOT NULL,
  account_id UUID NOT NULL,
  grant_id UUID NOT NULL REFERENCES social_telegram_links (grant_id) ON DELETE CASCADE,
  wallet_id TEXT NOT NULL CHECK (wallet_id ~ '^[A-Za-z0-9_-]{1,128}$' AND wallet_id NOT LIKE 'ai-%'),
  address TEXT NOT NULL CHECK (address ~ '^0x[0-9a-f]{64}$'),
  activation_id UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  PRIMARY KEY (bot_id, account_id, grant_id, wallet_id),
  UNIQUE (bot_id, wallet_id),
  UNIQUE (bot_id, address)
);
CREATE INDEX social_telegram_wallets_grant ON social_telegram_wallets (grant_id);

CREATE TABLE social_telegram_alerts (
  grant_id UUID PRIMARY KEY REFERENCES social_telegram_links (grant_id) ON DELETE CASCADE
);

-- Receipts and outstanding submissions outlive revocation. A deleted grant
-- or wallet activation cannot authorize a quote from before the disconnect.
CREATE TABLE social_telegram_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bot_id TEXT NOT NULL,
  account_id UUID NOT NULL,
  telegram_id TEXT NOT NULL,
  grant_id UUID NOT NULL,
  request_id TEXT NOT NULL CHECK (request_id ~ '^[A-Za-z0-9._:-]{1,128}$'),
  mode TEXT NOT NULL CHECK (mode IN ('paper','live')),
  wallet_id TEXT NOT NULL CHECK (wallet_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  wallet_address TEXT NOT NULL CHECK (wallet_address ~ '^0x[0-9a-f]{64}$'),
  activation_id UUID,
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  launch_id TEXT NOT NULL CHECK (launch_id ~ '^0x[0-9a-f]{64}$'),
  symbol TEXT NOT NULL CHECK (symbol ~ '^[_A-Za-z][_A-Za-z0-9]{0,127}$'),
  coin_type TEXT NOT NULL CHECK (coin_type ~ '^0x[0-9a-f]{64}::[_A-Za-z][_A-Za-z0-9]{0,127}::[_A-Za-z][_A-Za-z0-9]{0,127}$'
    AND split_part(coin_type, '::', 3) = symbol),
  slippage_bps INTEGER NOT NULL CHECK (slippage_bps BETWEEN 1 AND 1000),
  limit_price TEXT CHECK (limit_price ~ '^[0-9]{1,20}([.][0-9]{1,38})?$' AND limit_price::numeric > 0),
  amount TEXT NOT NULL CHECK (amount ~ '^[0-9]{1,20}([.][0-9]{1,19})?$' AND amount::numeric > 0),
  minimum TEXT NOT NULL CHECK (minimum ~ '^[0-9]{1,20}([.][0-9]{1,19})?$' AND minimum::numeric > 0),
  output TEXT NOT NULL CHECK (output ~ '^[0-9]{1,20}([.][0-9]{1,19})?$' AND output::numeric >= minimum::numeric),
  created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp() + interval '60 seconds',
  status TEXT NOT NULL DEFAULT 'open',
  digest TEXT UNIQUE CHECK (digest ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  simulation_output TEXT CHECK (simulation_output ~ '^[0-9]{1,20}([.][0-9]{1,19})?$' AND simulation_output::numeric >= minimum::numeric),
  simulation_checkpoint TEXT CHECK (simulation_checkpoint ~ '^[1-9][0-9]{0,19}$'),
  CHECK ((status = 'simulated') = (simulation_output IS NOT NULL)),
  CHECK ((status = 'simulated') = (simulation_checkpoint IS NOT NULL)),
  UNIQUE (grant_id, request_id),
  CHECK (side <> 'buy' OR (amount::numeric <= 1 AND scale(amount::numeric) <= 9)),
  -- The paper identifier is local to Blast and never grants signer access.
  CHECK ((mode = 'paper' AND wallet_id = 'ai-' || account_id::text AND activation_id IS NULL
          AND digest IS NULL AND status IN ('open','reviewed','simulating','simulated','failed','cancelled'))
      OR (mode = 'live' AND wallet_id NOT LIKE 'ai-%' AND activation_id IS NOT NULL
          AND status IN ('open','signing','submitted','confirmed','failed','cancelled')
          AND (status = 'failed' OR (status IN ('submitted','confirmed')) = (digest IS NOT NULL))))
);
CREATE INDEX social_telegram_orders_recent ON social_telegram_orders (grant_id, created_at DESC, id DESC);
-- Uncertain outcomes block further signing, including after a relink.
CREATE UNIQUE INDEX social_telegram_orders_inflight ON social_telegram_orders (wallet_id)
  WHERE status IN ('signing','submitted','simulating');
CREATE INDEX social_telegram_orders_pending ON social_telegram_orders (bot_id, id)
  WHERE status = 'submitted';

REVOKE ALL ON TABLE social_telegram_wallets, social_telegram_alerts, social_telegram_orders FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON TABLE social_telegram_alerts TO blast_web;
GRANT SELECT, DELETE, INSERT (bot_id, account_id, grant_id, wallet_id, address)
  ON TABLE social_telegram_wallets TO blast_web;
GRANT SELECT, UPDATE (status, digest, simulation_output, simulation_checkpoint),
  INSERT (bot_id, account_id, telegram_id, grant_id, request_id, mode, wallet_id, wallet_address, activation_id,
          side, launch_id, symbol, coin_type, slippage_bps, limit_price, amount, minimum, output)
  ON TABLE social_telegram_orders TO blast_web;
