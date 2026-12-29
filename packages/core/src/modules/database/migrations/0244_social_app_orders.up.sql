-- The iPhone app's orders on Sui, Solana and Robinhood Chain (docs/social/iphone-app-server.md, "Orders"). One order is a
-- few steps, and each attempt at a step is a row of its own. The web runtime writes all of it, and a pass in the same
-- process finishes what the app left open. Personal data: no replica grant.
SET LOCAL lock_timeout = '3s';

-- The person's wallets on the chains the website does not know. The Sui wallet stays where it is (social_account_wallets).
CREATE TABLE social_app_wallets (
  account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  chain text NOT NULL CHECK (chain IN ('solana', 'robinhood')),
  wallet_id text NOT NULL UNIQUE CHECK (char_length(wallet_id) BETWEEN 1 AND 128),
  address text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, chain),
  CONSTRAINT social_app_wallets_address UNIQUE (chain, address),
  CONSTRAINT social_app_wallets_address_shape CHECK (CASE chain
    WHEN 'solana' THEN address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
    ELSE address ~ '^0x[0-9a-f]{40}$' END)
);

CREATE TABLE social_app_orders (
  -- Made by the phone, so an answer that got lost never makes a second order.
  order_id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  side text NOT NULL CHECK (side IN ('buy', 'sell', 'withdraw')),
  asset_id text NOT NULL CHECK (char_length(asset_id) BETWEEN 8 AND 520),
  -- SHA-256 of what the first request asked for: a repeat must ask for the same, and one price makes one order.
  request_digest bytea NOT NULL UNIQUE CHECK (octet_length(request_digest) = 32),
  -- The price as the person tapped it, and what each step may do.
  terms jsonb NOT NULL CHECK (jsonb_typeof(terms) = 'object'),
  open boolean NOT NULL DEFAULT true,
  -- When it may be looked at again. Whoever looks moves it on first, so two never ask the chain at once.
  next_look_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX social_app_orders_history_idx ON social_app_orders (account_id, created_at DESC, order_id DESC);
CREATE INDEX social_app_orders_open_idx ON social_app_orders (next_look_at) WHERE open;

CREATE TABLE social_app_order_steps (
  order_id uuid NOT NULL REFERENCES social_app_orders (order_id),
  step smallint NOT NULL CHECK (step BETWEEN 1 AND 8),
  attempt smallint NOT NULL CHECK (attempt BETWEEN 1 AND 100),
  kind text NOT NULL CHECK (kind IN ('move', 'buy', 'sell', 'send')),
  chain text NOT NULL CHECK (chain IN ('sui', 'solana', 'robinhood')),
  to_chain text CHECK (to_chain IN ('sui', 'solana', 'robinhood') AND to_chain <> chain),
  state text NOT NULL DEFAULT 'waiting'
    CHECK (state IN ('waiting', 'approve', 'sent', 'checking', 'moving', 'done', 'failed', 'cancelled', 'returned')),
  reason text CHECK (reason ~ '^[a-z][a-z0-9_]{2,63}$'),
  -- What this attempt asks its chain for, and the price it was accepted at when it is a second try.
  ask jsonb NOT NULL CHECK (jsonb_typeof(ask) = 'object'),
  request_digest bytea UNIQUE CHECK (octet_length(request_digest) = 32),
  -- What it takes from the wallet, held while the step may still run. A later step takes what arrives on top.
  pay_asset_id text NOT NULL,
  pay_atoms numeric(78, 0) NOT NULL CHECK (pay_atoms >= 0),
  -- What Blast expects to pay for it in network fees and deposits, in millionths of a dollar.
  blast_cost numeric(20, 0) NOT NULL CHECK (blast_cost >= 0),
  -- The transaction to sign. `builds` counts them, so an approval for an older one is never recorded on a newer one.
  built jsonb CHECK (jsonb_typeof(built) = 'object'),
  builds integer NOT NULL DEFAULT 0 CHECK (builds >= 0),
  approve_by timestamptz,
  sign_until timestamptz,
  -- Written before anything is sent. `reference` finds the result on its chain, whatever happens to our answer.
  reference text CHECK (char_length(reference) BETWEEN 8 AND 200),
  sendable bytea CHECK (octet_length(sendable) BETWEEN 1 AND 131072),
  approved_at timestamptz,
  transaction_id text CHECK (char_length(transaction_id) BETWEEN 8 AND 200),
  received_atoms numeric(78, 0) CHECK (received_atoms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  PRIMARY KEY (order_id, step, attempt),
  -- One transaction belongs to one step.
  CONSTRAINT social_app_order_steps_reference UNIQUE (chain, reference),
  CONSTRAINT social_app_order_steps_move CHECK ((kind = 'move') = (to_chain IS NOT NULL)),
  CONSTRAINT social_app_order_steps_signed CHECK (
    (reference IS NULL) = (sendable IS NULL) AND (reference IS NULL) = (approved_at IS NULL)
    AND (reference IS NULL OR built IS NOT NULL)
    AND (state NOT IN ('sent', 'checking', 'moving', 'done', 'returned') OR reference IS NOT NULL)
    AND (state NOT IN ('waiting', 'approve', 'cancelled') OR reference IS NULL)
  ),
  CONSTRAINT social_app_order_steps_pays CHECK (built IS NULL OR pay_atoms > 0),
  CONSTRAINT social_app_order_steps_built CHECK (
    (built IS NULL) = (approve_by IS NULL) AND (built IS NULL) = (builds = 0) AND (state <> 'approve' OR built IS NOT NULL)
  ),
  CONSTRAINT social_app_order_steps_settled CHECK ((state IN ('done', 'failed', 'cancelled', 'returned')) = (settled_at IS NOT NULL))
);
CREATE INDEX social_app_order_steps_held_idx ON social_app_order_steps (pay_asset_id, order_id)
  WHERE state IN ('waiting', 'approve', 'sent', 'checking');

-- An approved transaction is kept for good, and a step that ended never changes.
CREATE FUNCTION social_app_order_steps_check_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.settled_at IS NOT NULL THEN
    RAISE EXCEPTION 'a finished step never changes' USING ERRCODE = 'check_violation', CONSTRAINT = 'social_app_order_steps_final';
  END IF;
  IF OLD.reference IS NOT NULL AND (NEW.reference, NEW.sendable, NEW.built, NEW.builds, NEW.approved_at, NEW.pay_asset_id, NEW.pay_atoms)
    IS DISTINCT FROM (OLD.reference, OLD.sendable, OLD.built, OLD.builds, OLD.approved_at, OLD.pay_asset_id, OLD.pay_atoms) THEN
    RAISE EXCEPTION 'an approved transaction never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'social_app_order_steps_approved';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER social_app_order_steps_immutable BEFORE UPDATE ON social_app_order_steps
  FOR EACH ROW EXECUTE FUNCTION social_app_order_steps_check_update();

-- Someone asked to delete their account while money was on its way. The deletion starts when their last order ends.
CREATE TABLE social_account_deletion_waits (
  account_id uuid PRIMARY KEY REFERENCES social_accounts (account_id),
  requested_at timestamptz NOT NULL DEFAULT now()
);

-- The version of the stock terms a person accepted, and when.
CREATE TABLE social_app_stock_terms (
  account_id uuid NOT NULL REFERENCES social_accounts (account_id),
  version text NOT NULL CHECK (char_length(version) BETWEEN 1 AND 32),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, version)
);

REVOKE ALL ON social_app_wallets, social_app_orders, social_app_order_steps, social_account_deletion_waits, social_app_stock_terms FROM PUBLIC;
GRANT SELECT, INSERT ON social_app_wallets, social_app_stock_terms TO blast_web;
GRANT SELECT, INSERT ON social_app_orders, social_app_order_steps TO blast_web;
GRANT UPDATE (open, next_look_at, updated_at) ON social_app_orders TO blast_web;
GRANT UPDATE (state, reason, pay_atoms, built, builds, approve_by, sign_until, reference, sendable, approved_at, transaction_id,
  received_atoms, settled_at) ON social_app_order_steps TO blast_web;
GRANT SELECT, INSERT, DELETE ON social_account_deletion_waits TO blast_web;
