import type { Pool } from "pg";
import { LISTED_COIN_ROWS } from "../social/listed-coins.ts";

/**
 * Test fixtures for the shared-database roles. Test-only, like testing.ts.
 */
export const ROLES = [
  "blast_indexer",
  "blast_migration",
  "blast_web",
  "blast_watcher",
  "blast_social",
  "blast_replica",
] as const;
export type Role = (typeof ROLES)[number];

/** The same database as a runtime login that holds `role`: a distinct connection string. */
export function urlAs(databaseUrl: string, role: Role): string {
  const url = new URL(databaseUrl);
  url.searchParams.set("options", `-c role=${role}`);
  return url.toString();
}

/** The fixture's committed checkpoint, chain id (hex), network and SDK deployment fingerprint. */
export const FIXTURE_CHECKPOINT = 326_274_009;
export const FIXTURE_CHAIN_ID = "35834a8a";
export const FIXTURE_NETWORK = "mainnet";
export const FIXTURE_FINGERPRINT =
  "5d2f2a4be1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c";

/** This reduced fixture's complete inventory; daily-reward suites provide their own additional views. */
export const CHAIN_FIXTURE_VIEWS = [
  "chain_read_v1.activity",
  "chain_read_v1.curve_sell_returns",
  "chain_read_v1.blast_pnl_activity",
  "chain_read_v1.blast_pnl_buy_evidence",
  "chain_read_v1.blast_pnl_trade_evidence",
  "chain_read_v1.blast_pnl_inventory",
  "chain_read_v1.blast_pnl_period",
  "chain_read_v1.blast_pnl_receipt_coverage",
  "chain_read_v1.blast_pnl_receipt_movements",
  "chain_read_v1.blast_pnl_receipt_settlements",
  "chain_read_v1.blast_pnl_receipt_wallets",
  "chain_read_v1.checkpoint_headers",
  "chain_read_v1.coin_balances",
  "chain_read_v1.dex_swap_volume",
  "chain_read_v1.wallet_balances",
  "chain_read_v1.wallet_coin_changes",
  "chain_read_v1.wallet_services",
  "chain_read_v1.wallet_sync",
  "chain_read_v1.coin_holder_history",
  "chain_read_v1.coin_metadata",
  "chain_read_v1.coin_unavailable",
  "chain_read_v1.coins",
  "chain_read_v1.launch_roles",
  "chain_read_v1.listed_coins",
  "chain_read_v1.presale_coin_supply",
  "chain_read_v1.lifecycle_planning",
  "chain_read_v1.pool_activity_sides",
  "chain_read_v1.pool_reserves",
  "chain_read_v1.pools",
  "chain_read_v1.presale_lifecycle",
  "chain_read_v1.presale_pool_price_history",
  "chain_read_v1.presale_pool_prices",
  "chain_read_v1.presale_pool_swaps",
  "chain_read_v1.presale_positions",
  "chain_read_v1.presales",
  "chain_read_v1.price_at_candles_1m",
  "chain_read_v1.price_history",
  "chain_read_v1.prices",
  "chain_read_v1.projection_coverage",
  "chain_read_v1.transaction_evidence",
  "chain_read_v1.utility_vesting_events",
  "chain_read_v1.vesting_schedules",
  "chain_read_v1.vault_rounds",
  "chain_read_v1.vault_reward_payouts",
  "chain_read_v1.vaults",
  "chain_read_v1.watermark",
] as const;

/**
 * Native intake/cut gates mirror the shared-intake migration; fixture transaction
 * evidence is explicitly supplied by tests in the production view format.
 * blast-infra's `2026-09-30-000000_database_roles` and
 * `2026-09-30-100000_chain_read_views` over a reduced chain schema, mirrored
 * from blast-infra `lst/T-003-1@0de1de7`; review it when either migration
 * changes (the one-off cross-repository grant check compared them). Like the
 * first it creates the six roles when missing and grants `blast_indexer` to
 * `blast_migration`, guarded because roles and memberships are cluster-wide
 * and other databases race to create them, so the fixture holds on a fresh
 * server. `blast_indexer` owns the tables and keeps CREATE on `public`. Like
 * the second, the engine's `deployment_identity` names the indexed deployment,
 * the `chain_read_v1` views (the same definitions) are the only chain
 * relations the four readers may read, and the framework's `watermarks` row
 * says which checkpoint the data reaches (committed now).
 *
 * The presale views mirror blast-infra `sfd/integration@48f54df` exactly
 * (column names, order, types and nullability): `presales`,
 * `presale_lifecycle`, `presale_positions` and `prices` from its migration
 * `2026-10-05-000000_chain_read_presale` (T-034), `vesting_schedules` from
 * `2026-10-06-000000_presale_vesting` (T-036, OA-18) with the steps of
 * `2026-12-19-000000_vesting_schedule_periods`, and the watermark's
 * appended per-pipeline columns. Remaining claims mirror
 * `2026-10-27-000000_presale_claimable_positions`. `price_history` mirrors blast-infra's
 * `2026-10-09-000000_chain_read_price_history` and its sale-coin rows of
 * `2026-10-18-000000_sale_coin_price_history` (R3-20, integration c81c5fd;
 * the six columns, their order and the tiers): one row per coin, tier (`5m`,
 * `1h`, `1d`) and epoch-aligned bucket, the price at its end and that
 * price's own time, `source` `pyth` (a quote coin) or `pool` (a sale coin);
 * the fixture keeps the rows in one table keyed `(coin_type, resolution,
 * bucket_ms)`, the order of blast-infra's keys. Their real semantics, which every reader
 * handles: `sale_*` is NULL until the sale coin's metadata is seen,
 * `quote_*` NULL for a quote the engine's quote table omits, `venue` NULL
 * for a migration witness other than Cetus's or Bluefin's; `start_ms` and
 * `end_ms` are 0 until the sale opens; an allowlisted sale has
 * `min_commitment` 1 and `wallet_cap` NULL; `last_commit_ms` is NULL for a
 * position known only from its claim; Pyth prices have one-second
 * `as_of_ms`; vesting `cliff_ms` and `end_ms` are NUMERIC (beyond BIGINT).
 * `activity` (T-033), `coin_balances`, `coin_holder_history` and pool
 * `prices` rows (T-037) still mirror the social feed's contract (social-feed
 * T-001) until blast-infra publishes them; `activity`'s slots are blast-infra's
 * u32 cursor parts as its view publishes them (BIGINT, so a T-038 trade row's
 * `event_slot` 4294967295 fits). Rows live in the test-only
 * `blast_infra_fixture` schema, which `chain-read-rows.ts` seeds; the fixture
 * starts them empty, but for `listed_coins`: no process starts without a coin list.
 */
export const CHAIN_FIXTURE = `
  DO $$
  DECLARE
    name TEXT;
  BEGIN
    FOREACH name IN ARRAY ARRAY[
      'blast_migration', 'blast_indexer', 'blast_web', 'blast_watcher', 'blast_social', 'blast_replica'
    ] LOOP
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = name) THEN
        BEGIN
          EXECUTE format('CREATE ROLE %I NOLOGIN', name);
        EXCEPTION WHEN duplicate_object OR unique_violation THEN
          NULL;
        END;
      END IF;
    END LOOP;
    IF NOT EXISTS (
      SELECT FROM pg_auth_members
      WHERE roleid = 'blast_indexer'::regrole AND member = 'blast_migration'::regrole
    ) THEN
      BEGIN
        GRANT blast_indexer TO blast_migration WITH INHERIT TRUE, SET TRUE;
      EXCEPTION WHEN unique_violation THEN
        NULL;
      END;
    END IF;
  END
  $$;
  CREATE TABLE coins (
    coin_type TEXT PRIMARY KEY,
    decimals SMALLINT NOT NULL,
    launcher TEXT NOT NULL,
    creator TEXT,
    metadata JSONB,
    pool_key TEXT,
    created_checkpoint BIGINT NOT NULL,
    created_at_ms BIGINT NOT NULL,
    currency_supply NUMERIC NOT NULL DEFAULT 0,
    balance_0x0 NUMERIC NOT NULL DEFAULT 0
  );
  CREATE TABLE presale_coin_metadata (coin_type TEXT PRIMARY KEY, total_supply NUMERIC);
  CREATE TABLE pools (
    pool_key TEXT PRIMARY KEY,
    venue TEXT NOT NULL,
    coin_type TEXT NOT NULL,
    quote_type TEXT NOT NULL,
    lifecycle TEXT NOT NULL,
    created_checkpoint BIGINT NOT NULL,
    created_at_ms BIGINT NOT NULL,
    quote_reserve NUMERIC,
    params JSONB
  );
  CREATE TABLE watermarks (
    pipeline TEXT PRIMARY KEY,
    epoch_hi_inclusive BIGINT NOT NULL,
    checkpoint_hi_inclusive BIGINT NOT NULL,
    tx_hi BIGINT NOT NULL,
    timestamp_ms_hi_inclusive BIGINT NOT NULL,
    reader_lo BIGINT NOT NULL,
    pruner_timestamp TIMESTAMP NOT NULL,
    pruner_hi BIGINT NOT NULL,
    chain_id BYTEA
  );
  CREATE TABLE deployment_identity (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    network TEXT NOT NULL,
    deployment_fingerprint TEXT NOT NULL
  );
  GRANT USAGE, CREATE ON SCHEMA public TO blast_indexer;
  ALTER TABLE coins OWNER TO blast_indexer;
  ALTER TABLE presale_coin_metadata OWNER TO blast_indexer;
  ALTER TABLE pools OWNER TO blast_indexer;
  ALTER TABLE watermarks OWNER TO blast_indexer;
  ALTER TABLE deployment_identity OWNER TO blast_indexer;
  REVOKE ALL ON coins, pools, watermarks, deployment_identity
    FROM PUBLIC, blast_web, blast_watcher, blast_social, blast_replica;

  CREATE SCHEMA chain_read_v1;
  REVOKE ALL ON SCHEMA chain_read_v1 FROM PUBLIC;
  GRANT USAGE, CREATE ON SCHEMA chain_read_v1 TO blast_indexer;
  GRANT USAGE ON SCHEMA chain_read_v1 TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE VIEW chain_read_v1.coins AS
  SELECT coin_type, metadata ->> 'name' AS name, metadata ->> 'symbol' AS symbol,
    metadata ->> 'description' AS description, metadata ->> 'icon_url' AS icon_url,
    decimals, launcher, creator, pool_key, created_checkpoint, created_at_ms,
    greatest(currency_supply - balance_0x0, 0) AS supply, currency_supply AS total_supply
  FROM public.coins;
  CREATE VIEW chain_read_v1.launch_roles AS
  SELECT coin_type, launcher,
    CASE WHEN metadata ? 'dev' THEN metadata->>'dev' ELSE launcher END AS dev
  FROM public.coins c WHERE pool_key IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.pools p WHERE p.coin_type = c.coin_type AND p.venue = 'blast_curve');
  ALTER VIEW chain_read_v1.launch_roles OWNER TO blast_indexer;
  GRANT SELECT ON chain_read_v1.launch_roles TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE VIEW chain_read_v1.presale_coin_supply AS
  SELECT coin_type, total_supply FROM presale_coin_metadata WHERE total_supply IS NOT NULL;
  CREATE VIEW chain_read_v1.pools AS
  SELECT pool_key, venue, split_part(pool_key, ':', 2) AS pool_id, coin_type, quote_type, lifecycle,
    created_checkpoint, created_at_ms, quote_reserve::NUMERIC AS quote_reserve,
    (params->>'graduation_target')::NUMERIC AS graduation_target
  FROM public.pools;
  CREATE VIEW chain_read_v1.watermark AS
  SELECT d.network, d.deployment_fingerprint, encode(w.chain_id, 'hex') AS chain_id,
    w.checkpoint_hi_inclusive AS checkpoint, w.timestamp_ms_hi_inclusive AS timestamp_ms,
    (extract(epoch FROM statement_timestamp()) * 1000)::BIGINT AS observed_ms,
    CASE WHEN w.timestamp_ms_hi_inclusive IS NOT NULL THEN greatest(
      (extract(epoch FROM statement_timestamp()) * 1000)::BIGINT - w.timestamp_ms_hi_inclusive, 0
    ) END AS lag_ms,
    w.checkpoint_hi_inclusive AS market_checkpoint, w.timestamp_ms_hi_inclusive AS market_timestamp_ms,
    p.checkpoint_hi_inclusive AS presale_checkpoint, p.timestamp_ms_hi_inclusive AS presale_timestamp_ms
  FROM public.deployment_identity d
  LEFT JOIN public.watermarks w ON w.pipeline = 'market' AND w.reader_lo <= w.checkpoint_hi_inclusive
  LEFT JOIN public.watermarks p ON p.pipeline = 'presale' AND p.reader_lo <= p.checkpoint_hi_inclusive;
  ALTER VIEW chain_read_v1.coins OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.presale_coin_supply OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.pools OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.watermark OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.coins, chain_read_v1.presale_coin_supply, chain_read_v1.pools, chain_read_v1.watermark FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.coins, chain_read_v1.presale_coin_supply, chain_read_v1.pools, chain_read_v1.watermark
    TO blast_web, blast_watcher, blast_social, blast_replica;

-- Native evidence is committed before any domain decoder sees it. It is not part of
-- the yearly projection archive: unfinished consumers must retain their replay inputs.
CREATE TABLE checkpoint_journal (
    checkpoint BIGINT PRIMARY KEY CHECK (checkpoint >= 0),
    network TEXT NOT NULL,
    digest TEXT NOT NULL UNIQUE,
    previous_digest TEXT,
    epoch BIGINT NOT NULL CHECK (epoch >= 0),
    timestamp_ms BIGINT NOT NULL CHECK (timestamp_ms >= 0),
    total_transactions BIGINT NOT NULL CHECK (total_transactions >= 0),
    format_version INTEGER NOT NULL CHECK (format_version = 1),
    payload BYTEA NOT NULL CHECK (octet_length(payload) <= 134217728),
    payload_hash BYTEA NOT NULL CHECK (octet_length(payload_hash) = 32)
);

CREATE TABLE native_transactions (
    checkpoint BIGINT NOT NULL REFERENCES checkpoint_journal(checkpoint),
    tx_slot BIGINT NOT NULL CHECK (tx_slot > 0),
    tx_digest TEXT NOT NULL UNIQUE,
    sender TEXT NOT NULL,
    gas_owner TEXT NOT NULL,
    success BOOLEAN NOT NULL,
    net_gas BIGINT NOT NULL,
    PRIMARY KEY (checkpoint, tx_slot)
);

CREATE TABLE native_events (
    checkpoint BIGINT NOT NULL,
    tx_slot BIGINT NOT NULL,
    event_slot BIGINT NOT NULL CHECK (event_slot >= 0),
    package TEXT NOT NULL,
    event_type TEXT NOT NULL,
    sender TEXT NOT NULL,
    bcs BYTEA NOT NULL,
    PRIMARY KEY (checkpoint, tx_slot, event_slot),
    FOREIGN KEY (checkpoint, tx_slot) REFERENCES native_transactions(checkpoint, tx_slot)
);

CREATE TABLE projection_faults (
    pipeline TEXT PRIMARY KEY,
    checkpoint BIGINT NOT NULL CHECK (checkpoint >= 0),
    event_type TEXT NOT NULL,
    reason TEXT NOT NULL
);

ALTER TABLE checkpoint_journal OWNER TO blast_indexer;
ALTER TABLE native_transactions OWNER TO blast_indexer;
ALTER TABLE native_events OWNER TO blast_indexer;
ALTER TABLE projection_faults OWNER TO blast_indexer;

CREATE VIEW chain_read_v1.projection_coverage AS
SELECT w.pipeline, d.network, d.deployment_fingerprint,
       CASE WHEN w.reader_lo <= w.checkpoint_hi_inclusive
            THEN w.checkpoint_hi_inclusive END AS checkpoint,
       CASE WHEN w.reader_lo <= w.checkpoint_hi_inclusive
            THEN w.timestamp_ms_hi_inclusive END AS timestamp_ms,
       j.digest AS checkpoint_digest, w.reader_lo AS first_checkpoint,
       f.checkpoint AS fault_checkpoint, f.event_type AS fault_event_type, f.reason AS fault_reason
FROM watermarks w CROSS JOIN deployment_identity d
LEFT JOIN projection_faults f ON f.pipeline = w.pipeline
LEFT JOIN checkpoint_journal j ON j.checkpoint = w.checkpoint_hi_inclusive;

ALTER VIEW chain_read_v1.projection_coverage OWNER TO blast_indexer;
REVOKE ALL ON chain_read_v1.projection_coverage FROM PUBLIC;
GRANT SELECT ON chain_read_v1.projection_coverage TO blast_web, blast_watcher, blast_social, blast_replica;

-- Call inside the same repeatable-read transaction as the data reads. On a replica,
-- absent/lagged rows raise an error; they cannot be mistaken for a zero balance.
CREATE FUNCTION chain_read_v1.require_cut(
    expected_network TEXT, expected_fingerprint TEXT, at_checkpoint BIGINT, expected_digest TEXT, projections TEXT[]
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_catalog AS $$
BEGIN
    IF current_setting('transaction_isolation') NOT IN ('repeatable read', 'serializable') THEN
        RAISE EXCEPTION 'cut-bound reads require a repeatable-read transaction';
    END IF;
    IF at_checkpoint IS NULL OR at_checkpoint < 0 OR expected_network IS NULL OR expected_digest IS NULL
       OR projections IS NULL OR cardinality(projections) = 0
       OR array_position(projections, NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'invalid complete cut';
    END IF;
    IF NOT EXISTS (SELECT FROM deployment_identity WHERE network = expected_network
                   AND deployment_fingerprint IS NOT DISTINCT FROM expected_fingerprint) THEN
        RAISE EXCEPTION 'deployment identity does not match the requested cut';
    END IF;
    IF NOT EXISTS (SELECT FROM checkpoint_journal
                   WHERE checkpoint = at_checkpoint AND network = expected_network
                     AND digest = expected_digest) THEN
        RAISE EXCEPTION 'native checkpoint cut is unavailable';
    END IF;
    IF EXISTS (
        SELECT FROM unnest(projections || ARRAY['intake']) requested(pipeline)
        LEFT JOIN chain_read_v1.projection_coverage coverage USING (pipeline)
        WHERE coverage.network IS DISTINCT FROM expected_network
           OR coverage.checkpoint IS NULL OR coverage.checkpoint < at_checkpoint
           OR coverage.first_checkpoint > at_checkpoint
           OR coverage.fault_checkpoint <= at_checkpoint
    ) THEN
        RAISE EXCEPTION 'required projection cut is unavailable or faulty';
    END IF;
END
$$;

ALTER FUNCTION chain_read_v1.require_cut(TEXT, TEXT, BIGINT, TEXT, TEXT[]) OWNER TO blast_indexer;
REVOKE ALL ON FUNCTION chain_read_v1.require_cut(TEXT, TEXT, BIGINT, TEXT, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION chain_read_v1.require_cut(TEXT, TEXT, BIGINT, TEXT, TEXT[])
TO blast_web, blast_watcher, blast_social, blast_replica;

  CREATE SCHEMA blast_infra_fixture AUTHORIZATION blast_indexer;
  REVOKE ALL ON SCHEMA blast_infra_fixture FROM PUBLIC;
  CREATE TABLE blast_infra_fixture.transaction_evidence (
    digest TEXT PRIMARY KEY,
    checkpoint BIGINT NOT NULL REFERENCES checkpoint_journal(checkpoint),
    timestamp_ms BIGINT NOT NULL,
    sender TEXT NOT NULL,
    success BOOLEAN NOT NULL,
    events JSONB NOT NULL CHECK (jsonb_typeof(events) = 'array')
  );
  ALTER TABLE blast_infra_fixture.transaction_evidence OWNER TO blast_indexer;
  CREATE VIEW chain_read_v1.transaction_evidence AS
  SELECT digest, checkpoint, timestamp_ms, sender, success, events
  FROM blast_infra_fixture.transaction_evidence;
  ALTER VIEW chain_read_v1.transaction_evidence OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.transaction_evidence FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.transaction_evidence TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.activity (
    checkpoint BIGINT NOT NULL,
    tx_slot BIGINT NOT NULL CHECK (tx_slot BETWEEN 0 AND 4294967295),
    event_slot BIGINT NOT NULL CHECK (event_slot BETWEEN 0 AND 4294967295),
    part BIGINT NOT NULL CHECK (part BETWEEN 0 AND 4294967295),
    timestamp_ms BIGINT NOT NULL,
    digest TEXT NOT NULL,
    kind TEXT NOT NULL,
    product TEXT NOT NULL,
    actor TEXT NOT NULL,
    tx_sender TEXT NOT NULL,
    presale_id TEXT,
    coin_type TEXT,
    quote_type TEXT NOT NULL,
    quote_amount NUMERIC NOT NULL,
    coin_amount NUMERIC,
    quote_refund NUMERIC,
    usd_value NUMERIC,
    usd_price_as_of_ms BIGINT,
    venue TEXT,
    participants_after BIGINT,
    total_commitments_after NUMERIC,
    market_cap_usd NUMERIC,
    curve_sell_cost NUMERIC,
    PRIMARY KEY (checkpoint, tx_slot, event_slot, part)
  );
  CREATE TABLE blast_infra_fixture.presale_lifecycle (
    presale_id TEXT NOT NULL,
    state TEXT NOT NULL,
    digest TEXT NOT NULL,
    timestamp_ms BIGINT NOT NULL,
    checkpoint BIGINT NOT NULL,
    PRIMARY KEY (presale_id, state)
  );
  -- Reduced Home coin-discovery projection of the standalone vault reader.
  CREATE TABLE blast_infra_fixture.vaults (
    vault_id TEXT PRIMARY KEY, presale_id TEXT, meme_type TEXT NOT NULL,
    name TEXT, symbol TEXT, icon_url TEXT, decimals SMALLINT,
    venue_type TEXT NOT NULL, pool_id TEXT NOT NULL, quote_type TEXT NOT NULL,
    quote_symbol TEXT, quote_decimals SMALLINT, created_checkpoint BIGINT NOT NULL,
    canonical_market_pool BOOLEAN NOT NULL DEFAULT TRUE,
    origin_kind TEXT NOT NULL DEFAULT 'launch', origin_id TEXT UNIQUE,
    venue TEXT NOT NULL DEFAULT 'cetus', created_tx_slot INTEGER NOT NULL DEFAULT 0,
    created_event_slot INTEGER NOT NULL DEFAULT 0, fee_split JSONB NOT NULL DEFAULT '{"routes":[]}'
  );
  CREATE VIEW chain_read_v1.vaults AS SELECT * FROM blast_infra_fixture.vaults;
  ALTER VIEW chain_read_v1.vaults OWNER TO blast_indexer;
  GRANT SELECT ON blast_infra_fixture.vaults TO blast_indexer;
  REVOKE ALL ON chain_read_v1.vaults FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.vaults TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.vault_rounds (
    round_id TEXT PRIMARY KEY, vault_id TEXT NOT NULL REFERENCES blast_infra_fixture.vaults,
    number NUMERIC NOT NULL, UNIQUE (vault_id, number)
  );
  CREATE TABLE blast_infra_fixture.vault_reward_payouts (
    round_id TEXT NOT NULL REFERENCES blast_infra_fixture.vault_rounds,
    index NUMERIC NOT NULL, vault_id TEXT NOT NULL REFERENCES blast_infra_fixture.vaults,
    beneficiary TEXT NOT NULL, meme_amount NUMERIC NOT NULL, quote_amount NUMERIC NOT NULL,
    checkpoint BIGINT NOT NULL, tx_slot INTEGER NOT NULL, event_slot INTEGER NOT NULL,
    timestamp_ms BIGINT NOT NULL, tx_digest TEXT NOT NULL, relayed_by TEXT,
    PRIMARY KEY (round_id, index)
  );
  CREATE VIEW chain_read_v1.vault_rounds AS SELECT * FROM blast_infra_fixture.vault_rounds;
  CREATE VIEW chain_read_v1.vault_reward_payouts AS SELECT * FROM blast_infra_fixture.vault_reward_payouts;
  ALTER TABLE blast_infra_fixture.vault_rounds OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.vault_reward_payouts OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.vault_rounds OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.vault_reward_payouts OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.vault_rounds, chain_read_v1.vault_reward_payouts FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.vault_rounds, chain_read_v1.vault_reward_payouts
    TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.presales (
    presale_id TEXT PRIMARY KEY,
    creator TEXT,
    created_at_ms BIGINT,
    sale_token TEXT NOT NULL,
    quote_type TEXT NOT NULL,
    sale_symbol TEXT,
    sale_name TEXT,
    sale_icon_url TEXT,
    sale_decimals SMALLINT,
    quote_symbol TEXT,
    quote_decimals SMALLINT,
    lifecycle TEXT NOT NULL CHECK (lifecycle IN ('pending', 'open', 'funded', 'migrated', 'cancelled')),
    start_ms BIGINT NOT NULL,
    liquidity_deadline_ms NUMERIC,
    pool_creation_id TEXT,
    end_ms BIGINT NOT NULL,
    raise_target NUMERIC NOT NULL,
    min_commitment NUMERIC NOT NULL,
    wallet_cap NUMERIC,
    total_commitments NUMERIC NOT NULL,
    participants BIGINT NOT NULL,
    -- aftermath: the Aftermath DAO-pool vendor (blast-infra's generation-2 view), whose pool_id is the AMM pool.
    venue TEXT CHECK (venue IN ('cetus', 'bluefin', 'aftermath')),
    pool_id TEXT,
    updated_checkpoint BIGINT NOT NULL,
    partner_id TEXT,
    -- The sale coin's metadata arrives as one row, and so does the quote's.
    CHECK (num_nulls(sale_symbol, sale_name, sale_icon_url, sale_decimals) IN (0, 4)),
    CHECK (num_nulls(quote_symbol, quote_decimals) IN (0, 2))
  );
  CREATE TABLE blast_infra_fixture.presale_positions (
    presale_id TEXT NOT NULL,
    wallet TEXT NOT NULL,
    commitment NUMERIC NOT NULL,
    last_commit_ms BIGINT,
    claim_digest TEXT,
    claimed_tokens NUMERIC,
    claimed_quote_refund NUMERIC,
    claimed_ms BIGINT,
    claimable_tokens NUMERIC,
    claimable_quote_refund NUMERIC,
    participant_vesting JSONB,
    claim_vesting_id TEXT,
    PRIMARY KEY (presale_id, wallet)
  );
  CREATE TABLE blast_infra_fixture.coin_balances (
    coin_type TEXT NOT NULL,
    owner TEXT NOT NULL,
    balance NUMERIC NOT NULL,
    updated_checkpoint BIGINT NOT NULL,
    PRIMARY KEY (coin_type, owner)
  );
  CREATE TABLE blast_infra_fixture.coin_holder_history (
    coin_type TEXT NOT NULL,
    checkpoint BIGINT NOT NULL,
    timestamp_ms BIGINT NOT NULL,
    holders BIGINT NOT NULL,
    PRIMARY KEY (coin_type, checkpoint)
  );
  CREATE TABLE blast_infra_fixture.prices (
    coin_type TEXT PRIMARY KEY,
    usd_price NUMERIC NOT NULL,
    as_of_ms BIGINT NOT NULL,
    source TEXT NOT NULL
  );
  -- blast-infra's one coin list (deploy/coins.mainnet.toml), as its view publishes it.
  CREATE TABLE blast_infra_fixture.listed_coins (
    coin_type TEXT PRIMARY KEY,
    position INTEGER NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    category TEXT,
    symbol TEXT NOT NULL,
    name TEXT NOT NULL,
    chain_name TEXT,
    decimals SMALLINT NOT NULL,
    icon_url TEXT,
    site_icon_url TEXT,
    metadata_id TEXT,
    dev TEXT,
    verified_team BOOLEAN NOT NULL,
    verified_community BOOLEAN NOT NULL,
    post_quantum TEXT,
    raise_order INTEGER UNIQUE,
    wallet_order INTEGER UNIQUE,
    usd_stable BOOLEAN NOT NULL,
    price_source TEXT,
    holders_tracked BOOLEAN NOT NULL,
    tracking_started_at_ms BIGINT,
    pools JSONB NOT NULL
  );
  -- blast-infra's usd_price_buckets keyed as the view reads it: one coin's tier over a range of buckets.
  CREATE TABLE blast_infra_fixture.price_history (
    coin_type TEXT NOT NULL,
    resolution TEXT NOT NULL CHECK (resolution IN ('5m', '1h', '1d')),
    bucket_ms BIGINT NOT NULL,
    usd_price NUMERIC NOT NULL,
    as_of_ms BIGINT NOT NULL,
    source TEXT NOT NULL,
    CHECK (bucket_ms % CASE resolution WHEN '5m' THEN 300000 WHEN '1h' THEN 3600000 ELSE 86400000 END = 0),
    CHECK (as_of_ms >= bucket_ms AND as_of_ms < bucket_ms + CASE resolution WHEN '5m' THEN 300000 WHEN '1h' THEN 3600000 ELSE 86400000 END),
    PRIMARY KEY (coin_type, resolution, bucket_ms)
  );
  CREATE TABLE blast_infra_fixture.vesting_schedules (
    schedule_id TEXT PRIMARY KEY,
    presale_id TEXT NOT NULL,
    beneficiary TEXT NOT NULL,
    total NUMERIC NOT NULL,
    claimed NUMERIC NOT NULL,
    start_ms BIGINT NOT NULL,
    cliff_ms NUMERIC NOT NULL,
    end_ms NUMERIC NOT NULL,
    share TEXT NOT NULL DEFAULT 'token',
    asset TEXT NOT NULL DEFAULT 'sale_token',
    period_ms NUMERIC,
    periods NUMERIC,
    CHECK (start_ms + cliff_ms <= end_ms)
  );
  CREATE TABLE blast_infra_fixture.utility_vesting_events (
    checkpoint BIGINT NOT NULL,
    tx_slot BIGINT NOT NULL,
    event_slot BIGINT NOT NULL,
    schedule_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    timestamp_ms BIGINT NOT NULL,
    digest TEXT NOT NULL,
    payload JSONB NOT NULL,
    PRIMARY KEY (checkpoint, tx_slot, event_slot)
  );
  ALTER TABLE blast_infra_fixture.utility_vesting_events OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.activity OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.presale_lifecycle OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.presales OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.presale_positions OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.coin_balances OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.coin_holder_history OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.prices OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.listed_coins OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.vesting_schedules OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.price_history OWNER TO blast_indexer;

  CREATE VIEW chain_read_v1.activity AS
  SELECT checkpoint || ':' || tx_slot || ':' || event_slot || ':' || part AS activity_id,
    checkpoint, tx_slot, event_slot, part, timestamp_ms, digest, kind, product, actor, tx_sender,
    presale_id, coin_type, quote_type, quote_amount, coin_amount, quote_refund, usd_value, usd_price_as_of_ms,
    venue, participants_after, total_commitments_after, market_cap_usd
  FROM blast_infra_fixture.activity;
  CREATE VIEW chain_read_v1.curve_sell_returns AS
    SELECT checkpoint, tx_slot, event_slot, part, timestamp_ms, actor, coin_type,
      curve_sell_cost AS cost_atoms, quote_amount AS proceeds_atoms
    FROM blast_infra_fixture.activity
    WHERE product = 'market' AND kind = 'trade_sell' AND venue = 'blast_curve' AND presale_id IS NULL AND actor = tx_sender
      AND part = 0 AND event_slot < 4294967295 AND curve_sell_cost > 0;
  ALTER VIEW chain_read_v1.curve_sell_returns OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.curve_sell_returns FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.curve_sell_returns TO blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.pnl_accounting_period (
    singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
    first_checkpoint bigint
  );
  INSERT INTO blast_infra_fixture.pnl_accounting_period VALUES(true,1);
  ALTER TABLE blast_infra_fixture.pnl_accounting_period OWNER TO blast_indexer;
  CREATE VIEW chain_read_v1.blast_pnl_period AS
    SELECT first_checkpoint FROM blast_infra_fixture.pnl_accounting_period WHERE first_checkpoint IS NOT NULL;
  ALTER VIEW chain_read_v1.blast_pnl_period OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.blast_pnl_period FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.blast_pnl_period TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE VIEW chain_read_v1.blast_pnl_activity AS
    SELECT a.*, a.kind <> 'trade_unresolved' AND NOT (a.event_slot = 4294967295 AND EXISTS (
      SELECT 1 FROM blast_infra_fixture.activity native
      WHERE native.checkpoint = a.checkpoint AND native.tx_slot = a.tx_slot
        AND native.event_slot <> 4294967295
        AND native.coin_type = a.coin_type AND native.kind <> a.kind
        AND native.kind IN ('trade_buy', 'trade_sell')
    )) AS accounting_complete FROM chain_read_v1.activity a
    CROSS JOIN blast_infra_fixture.pnl_accounting_period period
    WHERE a.checkpoint >= period.first_checkpoint;
  ALTER VIEW chain_read_v1.blast_pnl_activity OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.blast_pnl_activity FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.blast_pnl_activity TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.balance_integrals (
    coin_type text, owner text, checkpoint bigint, tx_slot bigint, balance numeric,
    PRIMARY KEY (coin_type,owner,checkpoint,tx_slot)
  );
  CREATE TABLE blast_infra_fixture.balance_history_faults (coin_type text PRIMARY KEY);
  CREATE TABLE blast_infra_fixture.balance_history_coverage (first_checkpoint bigint, checkpoint bigint);
  INSERT INTO blast_infra_fixture.balance_history_coverage VALUES (1,9223372036854775807);
  ALTER TABLE blast_infra_fixture.balance_integrals OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.balance_history_faults OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.balance_history_coverage OWNER TO blast_indexer;
  CREATE TABLE blast_infra_fixture.sale_coins (coin_type text PRIMARY KEY, created_checkpoint bigint NOT NULL, presale_id text UNIQUE);
  ALTER TABLE blast_infra_fixture.sale_coins OWNER TO blast_indexer;
  CREATE VIEW chain_read_v1.blast_pnl_inventory AS
  SELECT a.*, prior.checkpoint AS previous_change,
         coalesce(current_point.balance, prior.balance, 0)::numeric AS balance_after,
         coalesce(c.first_checkpoint <= p.first_checkpoint AND c.checkpoint >= a.checkpoint
           -- Native deltas start at zero. Require a known issuance inside coverage,
           -- including presales from before the unified coin registry.
           AND least(launch.created_checkpoint, sale.created_checkpoint)
               BETWEEN c.first_checkpoint AND a.checkpoint
           AND NOT EXISTS (SELECT FROM blast_infra_fixture.balance_history_faults f WHERE f.coin_type = asset.coin_type), false)
           AS inventory_covered
  FROM chain_read_v1.blast_pnl_activity a
  CROSS JOIN chain_read_v1.blast_pnl_period p
  LEFT JOIN blast_infra_fixture.balance_history_coverage c ON true
  -- Synthetic opening commitments name the sale but have no coin_type.
  LEFT JOIN blast_infra_fixture.sale_coins opening ON a.coin_type IS NULL AND opening.presale_id = a.presale_id
  CROSS JOIN LATERAL (SELECT coalesce(a.coin_type, opening.coin_type) AS coin_type) asset
  LEFT JOIN public.coins launch ON launch.coin_type = asset.coin_type
  LEFT JOIN blast_infra_fixture.sale_coins sale ON sale.coin_type = asset.coin_type
  LEFT JOIN LATERAL (
      SELECT b.checkpoint, b.balance FROM blast_infra_fixture.balance_integrals b
      WHERE b.coin_type = asset.coin_type AND b.owner = a.actor AND b.checkpoint < a.checkpoint
      ORDER BY b.checkpoint DESC, b.tx_slot DESC LIMIT 1
  ) prior ON true
  LEFT JOIN LATERAL (
      SELECT b.balance FROM blast_infra_fixture.balance_integrals b
      WHERE b.coin_type = asset.coin_type AND b.owner = a.actor AND b.checkpoint = a.checkpoint
      ORDER BY b.tx_slot DESC LIMIT 1
  ) current_point ON true;
  ALTER VIEW chain_read_v1.blast_pnl_inventory OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.blast_pnl_inventory FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.blast_pnl_inventory TO blast_watcher;
  CREATE VIEW chain_read_v1.presale_lifecycle AS
  SELECT presale_id, state, digest, timestamp_ms, checkpoint FROM blast_infra_fixture.presale_lifecycle;
  CREATE VIEW chain_read_v1.presales AS
  SELECT presale_id, sale_token, quote_type, sale_symbol, sale_name, sale_icon_url, sale_decimals, quote_symbol,
    quote_decimals, lifecycle, start_ms, end_ms, raise_target, min_commitment, wallet_cap, total_commitments,
    participants, venue, pool_id, updated_checkpoint, creator, created_at_ms, partner_id
  FROM blast_infra_fixture.presales;
  CREATE TABLE blast_infra_fixture.coin_metadata (
    coin_type TEXT PRIMARY KEY,
    name TEXT,
    symbol TEXT,
    description TEXT,
    icon_url TEXT,
    decimals SMALLINT
  );
  CREATE VIEW chain_read_v1.coin_metadata AS
  SELECT coin_type, name, symbol, description, icon_url, decimals FROM blast_infra_fixture.coin_metadata;
  CREATE TABLE blast_infra_fixture.coin_unavailable (
    coin_type TEXT PRIMARY KEY, scope TEXT, reason TEXT, detail TEXT, event_type TEXT,
    checkpoint BIGINT, tx_slot BIGINT, event_slot BIGINT, since_ms BIGINT
  );
  CREATE VIEW chain_read_v1.coin_unavailable AS SELECT * FROM blast_infra_fixture.coin_unavailable;
  ALTER TABLE blast_infra_fixture.coin_unavailable OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.coin_unavailable OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.coin_unavailable FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.coin_unavailable TO blast_web, blast_watcher, blast_social, blast_replica;
  ALTER TABLE blast_infra_fixture.coin_metadata OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.coin_metadata OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.coin_metadata FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.coin_metadata TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE VIEW chain_read_v1.lifecycle_planning AS
  SELECT presale_id,sale_token,quote_type,lifecycle,venue,end_ms,liquidity_deadline_ms,pool_creation_id,updated_checkpoint
  FROM blast_infra_fixture.presales;
  ALTER VIEW chain_read_v1.lifecycle_planning OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.lifecycle_planning FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.lifecycle_planning TO blast_web,blast_watcher,blast_social,blast_replica;
  CREATE VIEW chain_read_v1.presale_positions AS
  SELECT presale_id, wallet, commitment, last_commit_ms, claim_digest, claimed_tokens, claimed_quote_refund, claimed_ms, claimable_tokens, claimable_quote_refund, participant_vesting, claim_vesting_id
  FROM blast_infra_fixture.presale_positions;
  CREATE TABLE blast_infra_fixture.wallet_sync (
    owner TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'ready', checkpoint BIGINT DEFAULT 80001,
    timestamp_ms BIGINT NOT NULL, refreshed_at TIMESTAMPTZ DEFAULT now()
  );
  CREATE VIEW chain_read_v1.wallet_balances AS
    SELECT owner, coin_type, balance FROM blast_infra_fixture.coin_balances WHERE balance > 0;
  CREATE VIEW chain_read_v1.wallet_sync AS SELECT * FROM blast_infra_fixture.wallet_sync;
  CREATE TABLE blast_infra_fixture.wallet_coin_changes (
    owner TEXT NOT NULL, coin_type TEXT NOT NULL, checkpoint BIGINT NOT NULL, tx_slot BIGINT NOT NULL, timestamp_ms BIGINT,
    digest TEXT, signer TEXT, change NUMERIC NOT NULL, tracked_from BIGINT, swaps BIGINT, swap_coin_amount NUMERIC, swap_usd NUMERIC
  );
  CREATE VIEW chain_read_v1.wallet_coin_changes AS SELECT * FROM blast_infra_fixture.wallet_coin_changes;
  ALTER TABLE blast_infra_fixture.wallet_coin_changes OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.wallet_coin_changes OWNER TO blast_indexer;
  GRANT SELECT ON chain_read_v1.wallet_coin_changes TO blast_web, blast_watcher, blast_social, blast_replica;
  ALTER TABLE blast_infra_fixture.wallet_sync OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.wallet_balances OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.wallet_sync OWNER TO blast_indexer;
  GRANT SELECT ON chain_read_v1.wallet_balances, chain_read_v1.wallet_sync TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.pnl_buy_evidence (
    checkpoint BIGINT, tx_slot BIGINT, event_slot BIGINT, part BIGINT, owner TEXT, coin_type TEXT, digest TEXT,
    coin_amount NUMERIC, quote_type TEXT, quote_amount NUMERIC, usd_value NUMERIC, fee_part BIGINT,
    PRIMARY KEY (checkpoint, tx_slot)
  );
  ALTER TABLE blast_infra_fixture.pnl_buy_evidence OWNER TO blast_indexer;
  CREATE VIEW chain_read_v1.blast_pnl_buy_evidence AS SELECT * FROM blast_infra_fixture.pnl_buy_evidence;
  ALTER VIEW chain_read_v1.blast_pnl_buy_evidence OWNER TO blast_indexer;
  GRANT SELECT ON chain_read_v1.blast_pnl_buy_evidence TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.pnl_historical_fills (
    LIKE blast_infra_fixture.pnl_buy_evidence INCLUDING INDEXES, kind TEXT NOT NULL
  );
  ALTER TABLE blast_infra_fixture.pnl_historical_fills OWNER TO blast_indexer;
  CREATE VIEW chain_read_v1.blast_pnl_trade_evidence AS
    SELECT b.*, 'trade_buy'::text AS kind FROM chain_read_v1.blast_pnl_buy_evidence b
    UNION ALL SELECT * FROM blast_infra_fixture.pnl_historical_fills;
  ALTER VIEW chain_read_v1.blast_pnl_trade_evidence OWNER TO blast_indexer;
  GRANT SELECT ON chain_read_v1.blast_pnl_trade_evidence TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.dex_swap_volume (
    checkpoint BIGINT NOT NULL, tx_slot BIGINT NOT NULL, event_slot BIGINT NOT NULL, timestamp_ms BIGINT NOT NULL,
    venue TEXT NOT NULL, pool_id TEXT NOT NULL, coin_type TEXT NOT NULL, quote_type TEXT NOT NULL, quote_amount NUMERIC NOT NULL, usd_value NUMERIC,
    PRIMARY KEY (checkpoint, tx_slot, event_slot, coin_type)
  );
  ALTER TABLE blast_infra_fixture.dex_swap_volume OWNER TO blast_indexer;
  CREATE VIEW chain_read_v1.dex_swap_volume AS SELECT * FROM blast_infra_fixture.dex_swap_volume;
  ALTER VIEW chain_read_v1.dex_swap_volume OWNER TO blast_indexer;
  GRANT SELECT ON chain_read_v1.dex_swap_volume TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.pnl_receipt_movements (
    owner TEXT NOT NULL, coin_type TEXT NOT NULL, checkpoint BIGINT NOT NULL, tx_slot BIGINT NOT NULL,
    timestamp_ms BIGINT NOT NULL, digest TEXT NOT NULL, counterparty TEXT, received NUMERIC NOT NULL, sent NUMERIC NOT NULL, custody_ambiguous BOOLEAN NOT NULL
  );
  CREATE TABLE blast_infra_fixture.pnl_receipt_coverage (
    coin_type TEXT PRIMARY KEY, first_checkpoint BIGINT NOT NULL, through_checkpoint BIGINT NOT NULL
  );
  CREATE TABLE blast_infra_fixture.pnl_receipt_wallets (
    owner TEXT PRIMARY KEY, through_checkpoint BIGINT NOT NULL, timestamp_ms BIGINT NOT NULL
  );
  ALTER TABLE blast_infra_fixture.pnl_receipt_wallets OWNER TO blast_indexer;
  CREATE VIEW chain_read_v1.blast_pnl_receipt_wallets AS SELECT * FROM blast_infra_fixture.pnl_receipt_wallets;
  ALTER VIEW chain_read_v1.blast_pnl_receipt_wallets OWNER TO blast_indexer;
  GRANT SELECT ON chain_read_v1.blast_pnl_receipt_wallets TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.pnl_receipt_settlements (
    checkpoint BIGINT NOT NULL, tx_slot BIGINT NOT NULL, event_slot BIGINT NOT NULL, part BIGINT NOT NULL,
    quote_type TEXT NOT NULL, quote_amount NUMERIC NOT NULL, usd_value NUMERIC,
    PRIMARY KEY (checkpoint, tx_slot, event_slot, part)
  );
  ALTER TABLE blast_infra_fixture.pnl_receipt_movements OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.pnl_receipt_coverage OWNER TO blast_indexer;
  CREATE VIEW chain_read_v1.blast_pnl_receipt_coverage AS
    SELECT * FROM blast_infra_fixture.pnl_receipt_coverage;
  CREATE VIEW chain_read_v1.blast_pnl_receipt_movements AS
    SELECT * FROM blast_infra_fixture.pnl_receipt_movements;
  CREATE VIEW chain_read_v1.blast_pnl_receipt_settlements AS
    SELECT * FROM blast_infra_fixture.pnl_receipt_settlements;
  ALTER VIEW chain_read_v1.blast_pnl_receipt_coverage OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.blast_pnl_receipt_movements OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.pnl_receipt_settlements OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.blast_pnl_receipt_settlements OWNER TO blast_indexer;
  GRANT SELECT ON chain_read_v1.blast_pnl_receipt_coverage,
    chain_read_v1.blast_pnl_receipt_movements, chain_read_v1.blast_pnl_receipt_settlements
    TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE VIEW chain_read_v1.coin_balances AS
  SELECT coin_type, owner, balance, updated_checkpoint FROM blast_infra_fixture.coin_balances;
  CREATE VIEW chain_read_v1.coin_holder_history AS
  SELECT coin_type, checkpoint, timestamp_ms, holders FROM blast_infra_fixture.coin_holder_history;
  CREATE VIEW chain_read_v1.prices AS
  SELECT coin_type, usd_price, as_of_ms, source FROM blast_infra_fixture.prices;
  CREATE VIEW chain_read_v1.listed_coins AS
  SELECT coin_type, position, kind, category, symbol, name, chain_name, decimals, icon_url, site_icon_url, metadata_id, dev, verified_team, verified_community,
    post_quantum, raise_order, wallet_order, usd_stable, price_source, holders_tracked, tracking_started_at_ms, pools
  FROM blast_infra_fixture.listed_coins;
  CREATE VIEW chain_read_v1.vesting_schedules AS
  SELECT schedule_id, presale_id, beneficiary, total, claimed, start_ms, cliff_ms, end_ms, share, asset, period_ms, periods FROM blast_infra_fixture.vesting_schedules;
  CREATE VIEW chain_read_v1.utility_vesting_events AS SELECT * FROM blast_infra_fixture.utility_vesting_events;
  ALTER VIEW chain_read_v1.utility_vesting_events OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.utility_vesting_events FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.utility_vesting_events TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE VIEW chain_read_v1.price_history AS
  SELECT coin_type, resolution, bucket_ms, trim_scale(usd_price) AS usd_price, as_of_ms, source FROM blast_infra_fixture.price_history;
  CREATE TABLE blast_infra_fixture.native_coin_prices (
    coin_type TEXT NOT NULL, cutoff_ms BIGINT NOT NULL, usd_price NUMERIC NOT NULL, as_of_ms BIGINT NOT NULL,
    PRIMARY KEY (coin_type, cutoff_ms, as_of_ms)
  );
  ALTER TABLE blast_infra_fixture.native_coin_prices OWNER TO blast_indexer;
  CREATE FUNCTION chain_read_v1.native_coin_price_at(TEXT, BIGINT)
    RETURNS TABLE (usd_price NUMERIC, as_of_ms BIGINT)
    LANGUAGE sql STABLE SECURITY DEFINER ROWS 1 SET search_path = pg_catalog AS $$
      SELECT p.usd_price, p.as_of_ms FROM blast_infra_fixture.native_coin_prices p
      WHERE p.coin_type = $1 AND p.cutoff_ms = $2 AND p.as_of_ms <= $2
      ORDER BY p.as_of_ms DESC LIMIT 1
    $$;
  ALTER FUNCTION chain_read_v1.native_coin_price_at(TEXT, BIGINT) OWNER TO blast_indexer;
  REVOKE ALL ON FUNCTION chain_read_v1.native_coin_price_at(TEXT, BIGINT) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION chain_read_v1.native_coin_price_at(TEXT, BIGINT)
    TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE FUNCTION chain_read_v1.coin_price_in_window(TEXT, BIGINT, BIGINT, BOOLEAN)
    RETURNS TABLE (usd_price NUMERIC, as_of_ms BIGINT)
    LANGUAGE sql STABLE SECURITY DEFINER ROWS 1 SET search_path = pg_catalog AS $$
      WITH native AS MATERIALIZED (
        SELECT p.usd_price, p.as_of_ms FROM blast_infra_fixture.native_coin_prices p
        WHERE p.coin_type = $1 AND p.cutoff_ms <= $2 AND p.as_of_ms > $2 AND p.as_of_ms <= $3 AND p.as_of_ms > p.cutoff_ms
        ORDER BY CASE WHEN $4 THEN p.as_of_ms ELSE -p.as_of_ms END LIMIT 1
      )
      SELECT observed.usd_price, observed.as_of_ms
      FROM (
        SELECT native.*, true AS is_native FROM native
        UNION ALL
        SELECT ph.usd_price, ph.as_of_ms, false
        FROM blast_infra_fixture.price_history ph
        WHERE ph.coin_type = $1 AND ph.resolution = '5m' AND ph.usd_price > 0
          AND ph.as_of_ms > $2 AND ph.as_of_ms <= $3 AND (NOT $4 OR NOT EXISTS (SELECT FROM native))
      ) observed
      WHERE $2 >= 0 AND $3::numeric - $2 <= 86400000
      ORDER BY CASE WHEN $4 THEN observed.as_of_ms ELSE -observed.as_of_ms END, observed.is_native DESC
      LIMIT 1
    $$;
  ALTER FUNCTION chain_read_v1.coin_price_in_window(TEXT, BIGINT, BIGINT, BOOLEAN) OWNER TO blast_indexer;
  REVOKE ALL ON FUNCTION chain_read_v1.coin_price_in_window(TEXT, BIGINT, BIGINT, BOOLEAN) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION chain_read_v1.coin_price_in_window(TEXT, BIGINT, BIGINT, BOOLEAN)
    TO blast_web, blast_watcher, blast_social, blast_replica;
  -- blast-infra's candles_1m, as its 2027-01-17-000000_price_at_inline publishes it: a row per minute with a trade.
  CREATE TABLE blast_infra_fixture.candles_1m (
    pool_key TEXT NOT NULL, bucket_start BIGINT NOT NULL, close NUMERIC NOT NULL, volume_usd NUMERIC,
    PRIMARY KEY (pool_key, bucket_start)
  );
  CREATE VIEW chain_read_v1.price_at_candles_1m AS
  SELECT pool_key, bucket_start, close, volume_usd FROM blast_infra_fixture.candles_1m;
  ALTER TABLE blast_infra_fixture.candles_1m OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.price_at_candles_1m OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.price_at_candles_1m FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.price_at_candles_1m TO blast_web, blast_social, blast_replica;
  CREATE TABLE blast_infra_fixture.presale_pool_prices (
    presale_id TEXT PRIMARY KEY, coin_type TEXT NOT NULL, quote_type TEXT NOT NULL,
    quote_symbol TEXT NOT NULL, price_quote NUMERIC NOT NULL, as_of_ms BIGINT NOT NULL
  );
  CREATE TABLE blast_infra_fixture.presale_pool_price_history (
    presale_id TEXT NOT NULL, resolution TEXT NOT NULL, bucket_ms BIGINT NOT NULL,
    price_quote NUMERIC NOT NULL, as_of_ms BIGINT NOT NULL,
    PRIMARY KEY (presale_id, resolution, bucket_ms)
  );
  CREATE VIEW chain_read_v1.presale_pool_prices AS SELECT * FROM blast_infra_fixture.presale_pool_prices;
  CREATE TABLE blast_infra_fixture.presale_pool_swaps (
    presale_id TEXT NOT NULL, coin_type TEXT NOT NULL, quote_type TEXT NOT NULL,
    pool_id TEXT NOT NULL, venue TEXT NOT NULL, checkpoint BIGINT NOT NULL,
    tx_slot BIGINT NOT NULL, event_slot BIGINT NOT NULL, timestamp_ms BIGINT NOT NULL,
    coin_amount NUMERIC, quote_amount NUMERIC,
    PRIMARY KEY (coin_type, checkpoint, tx_slot, event_slot)
  );
  CREATE TABLE blast_infra_fixture.checkpoint_headers (checkpoint BIGINT PRIMARY KEY, digest TEXT, timestamp_ms BIGINT NOT NULL);
  CREATE VIEW chain_read_v1.checkpoint_headers AS SELECT * FROM blast_infra_fixture.checkpoint_headers;
  ALTER TABLE blast_infra_fixture.checkpoint_headers OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.checkpoint_headers OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.checkpoint_headers FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.checkpoint_headers TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE VIEW chain_read_v1.presale_pool_swaps AS SELECT * FROM blast_infra_fixture.presale_pool_swaps;
  ALTER TABLE blast_infra_fixture.presale_pool_swaps OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.presale_pool_swaps OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.presale_pool_swaps FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.presale_pool_swaps TO blast_web, blast_watcher, blast_social, blast_replica;
  CREATE VIEW chain_read_v1.presale_pool_price_history AS SELECT * FROM blast_infra_fixture.presale_pool_price_history;
  ALTER VIEW chain_read_v1.presale_pool_prices OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.presale_pool_price_history OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.presale_pool_prices OWNER TO blast_indexer;
  ALTER TABLE blast_infra_fixture.presale_pool_price_history OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.presale_pool_prices, chain_read_v1.presale_pool_price_history FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.presale_pool_prices, chain_read_v1.presale_pool_price_history TO blast_web, blast_watcher, blast_social, blast_replica;
  -- blast-infra's sale_coin_pools with their balances: one row per tracked coin.
  CREATE TABLE blast_infra_fixture.pool_reserves (
    coin_type TEXT PRIMARY KEY, quote_type TEXT NOT NULL, presale_id TEXT NOT NULL, pool_id TEXT NOT NULL,
    venue TEXT NOT NULL, coin_reserve NUMERIC NOT NULL, quote_reserve NUMERIC NOT NULL,
    checkpoint BIGINT NOT NULL, timestamp_ms BIGINT NOT NULL
  );
  CREATE VIEW chain_read_v1.pool_reserves AS SELECT * FROM blast_infra_fixture.pool_reserves;
  ALTER TABLE blast_infra_fixture.pool_reserves OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.pool_reserves OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.pool_reserves FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.pool_reserves TO blast_web, blast_watcher, blast_social, blast_replica;
  -- blast-infra's pool_activity_minutes ring as \`chain_read_v1.pool_activity_sides\` (2027-01-25-010000): one row
  -- per pool slot, reused every 1,441 minutes, so readers filter by \`minute\`. Only the social and replica readers may read it.
  CREATE TABLE blast_infra_fixture.pool_activity_sides (
    pool_key TEXT NOT NULL, minute BIGINT NOT NULL CHECK (minute % 60000 = 0),
    volume_quote NUMERIC NOT NULL, bought_quote NUMERIC NOT NULL,
    PRIMARY KEY (pool_key, minute)
  );
  CREATE VIEW chain_read_v1.pool_activity_sides AS
  SELECT pool_key, minute, volume_quote, bought_quote FROM blast_infra_fixture.pool_activity_sides;
  ALTER TABLE blast_infra_fixture.pool_activity_sides OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.pool_activity_sides OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.pool_activity_sides FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.pool_activity_sides TO blast_social, blast_replica;
  -- The view blast-fun asks blast-infra to publish over \`wallet_link_services\` (its
  -- deploy/wallet-link-services.mainnet.toml): each listed service wallet in coin_balances' owner form.
  CREATE TABLE blast_infra_fixture.wallet_services (
    owner TEXT PRIMARY KEY CHECK (owner ~ '^0x[0-9a-f]{64}$'),
    kind TEXT NOT NULL CHECK (kind IN ('exchange', 'router', 'bridge', 'gas_station', 'payout', 'blast', 'service')),
    name TEXT NOT NULL
  );
  CREATE VIEW chain_read_v1.wallet_services AS SELECT owner, kind, name FROM blast_infra_fixture.wallet_services;
  ALTER TABLE blast_infra_fixture.wallet_services OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.wallet_services OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.wallet_services FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.wallet_services TO blast_web, blast_watcher, blast_social, blast_replica;
  ALTER VIEW chain_read_v1.activity OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.presale_lifecycle OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.presales OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.presale_positions OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.coin_balances OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.coin_holder_history OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.prices OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.listed_coins OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.vesting_schedules OWNER TO blast_indexer;
  ALTER VIEW chain_read_v1.price_history OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.activity, chain_read_v1.presale_lifecycle, chain_read_v1.presales,
    chain_read_v1.presale_positions, chain_read_v1.coin_balances, chain_read_v1.coin_holder_history,
    chain_read_v1.prices, chain_read_v1.listed_coins, chain_read_v1.vesting_schedules, chain_read_v1.price_history
  FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.activity, chain_read_v1.presale_lifecycle, chain_read_v1.presales,
    chain_read_v1.presale_positions, chain_read_v1.coin_balances, chain_read_v1.coin_holder_history,
    chain_read_v1.prices, chain_read_v1.listed_coins, chain_read_v1.vesting_schedules, chain_read_v1.price_history
  TO blast_web, blast_watcher, blast_social, blast_replica;

  INSERT INTO blast_infra_fixture.listed_coins
  SELECT * FROM jsonb_populate_recordset(NULL::blast_infra_fixture.listed_coins, $coins$${JSON.stringify(LISTED_COIN_ROWS)}$coins$);
  INSERT INTO coins (coin_type, decimals, launcher, creator, metadata, pool_key, created_checkpoint, created_at_ms)
  VALUES ('0x1::meme::MEME', 9, '0xc0ffee', '0xc0ffee',
    '{"name":"Meme","symbol":"MEME","description":"","icon_url":"https://i/meme.png"}',
    'blast_curve:0xpool', 900, 1790000000000);
  INSERT INTO pools (pool_key, venue, coin_type, quote_type, lifecycle, created_checkpoint, created_at_ms)
  VALUES ('blast_curve:0xpool', 'blast_curve', '0x1::meme::MEME', '0x2::sui::SUI', 'live', 900, 1790000000000);
  INSERT INTO deployment_identity (network, deployment_fingerprint)
  VALUES ('${FIXTURE_NETWORK}', '${FIXTURE_FINGERPRINT}');
  INSERT INTO watermarks
  SELECT pipeline, 900, ${FIXTURE_CHECKPOINT}, 1000, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    0, now(), 0, decode('${FIXTURE_CHAIN_ID}', 'hex')
  FROM unnest(ARRAY['market', 'presale', 'intake']) AS pipeline;
  INSERT INTO checkpoint_journal
  (checkpoint, network, digest, previous_digest, epoch, timestamp_ms, total_transactions, format_version, payload, payload_hash)
  SELECT ${FIXTURE_CHECKPOINT}, '${FIXTURE_NETWORK}', '${"1".repeat(32)}', NULL, 900,
    timestamp_ms_hi_inclusive, 0, 1, ''::bytea, decode(repeat('00',32),'hex')
  FROM watermarks WHERE pipeline = 'intake';
`;

/** Replay a fixed UTC day with the same clock for SQL watermark lag and the caller. */
export async function useFixtureClock(admin: Pool, nowMs: number): Promise<void> {
  await admin.query(`
    CREATE TABLE fixture_clock (now_ms bigint NOT NULL);
    ALTER VIEW chain_read_v1.watermark RENAME TO fixture_watermark;
    CREATE VIEW chain_read_v1.watermark AS
      SELECT w.network, w.deployment_fingerprint, w.chain_id, w.checkpoint, w.timestamp_ms,
        c.now_ms AS observed_ms, CASE WHEN w.timestamp_ms IS NOT NULL THEN greatest(c.now_ms - w.timestamp_ms, 0) END AS lag_ms,
        w.market_checkpoint, w.market_timestamp_ms, w.presale_checkpoint, w.presale_timestamp_ms
      FROM chain_read_v1.fixture_watermark w CROSS JOIN fixture_clock c;
    GRANT SELECT ON chain_read_v1.watermark TO blast_web, blast_watcher, blast_social, blast_replica`);
  await admin.query("INSERT INTO fixture_clock VALUES ($1)", [nowMs]);
}

/** blast-infra's `pipeline` committing a checkpoint `ageMs` before now, as its commit path advances the watermark. */
export function advanceWatermark(
  checkpoint: number,
  ageMs = 0,
  pipeline: "market" | "presale" = "market",
): string {
  return `UPDATE watermarks
    SET checkpoint_hi_inclusive = ${checkpoint},
        timestamp_ms_hi_inclusive = floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint - ${ageMs}
    WHERE pipeline = '${pipeline}'`;
}

/** Supply matching finalized receipts for simple one-leg trade fixtures only. */
export async function seedTradeReceipts(admin: Pool, through = 100000): Promise<void> {
  await admin.query(advanceWatermark(through));
  await admin.query(advanceWatermark(through, 0, "presale"));
  await admin.query("UPDATE blast_infra_fixture.wallet_sync SET checkpoint=$1", [through]);
  await admin.query(`TRUNCATE blast_infra_fixture.pnl_receipt_wallets, blast_infra_fixture.pnl_receipt_movements, blast_infra_fixture.pnl_receipt_coverage,
    blast_infra_fixture.pnl_buy_evidence, blast_infra_fixture.pnl_historical_fills, blast_infra_fixture.pnl_receipt_settlements;
    INSERT INTO blast_infra_fixture.pnl_receipt_movements
      SELECT a.actor, coalesce(p.sale_token, a.coin_type), a.checkpoint, a.tx_slot, a.timestamp_ms, a.digest, NULL,
        CASE WHEN a.kind IN ('trade_buy','presale_claim') THEN a.coin_amount ELSE 0 END,
        CASE WHEN a.kind='trade_sell' THEN a.coin_amount ELSE 0 END, false
      FROM chain_read_v1.blast_pnl_activity a LEFT JOIN chain_read_v1.presales p USING (presale_id)
      WHERE a.kind IN ('trade_buy','trade_sell','presale_claim') AND a.coin_amount > 0 AND coalesce(p.sale_token,a.coin_type) IS NOT NULL;
    INSERT INTO blast_infra_fixture.pnl_receipt_settlements
      SELECT checkpoint, tx_slot, event_slot, part, quote_type, quote_amount, usd_value
      FROM chain_read_v1.blast_pnl_activity WHERE kind IN ('trade_buy','trade_sell')`);
  await admin.query(`INSERT INTO blast_infra_fixture.pnl_receipt_coverage
    SELECT coin_type, 1, $1::bigint FROM blast_infra_fixture.pnl_receipt_movements
    UNION SELECT sale_token, 1, $1::bigint FROM chain_read_v1.presales WHERE sale_token IS NOT NULL`, [through]);
}

export async function resetSharedDatabase(admin: Pool): Promise<void> {
  await admin.query(`
    DROP SCHEMA IF EXISTS chain_v1 CASCADE;
    DROP SCHEMA IF EXISTS chain_read_v1 CASCADE;
    DROP SCHEMA IF EXISTS blast_infra_fixture CASCADE;
    DROP SCHEMA public CASCADE;
    CREATE SCHEMA public;
    ALTER SCHEMA public OWNER TO pg_database_owner;
    GRANT USAGE ON SCHEMA public TO PUBLIC;
  `);
}

/**
 * Stand-in for blast-infra's Release C board ranking (`chain_read_v1.account_pnl_rank`), with the contract's
 * columns and grants. Not part of `CHAIN_FIXTURE`: a default test database is the "view absent" case, and a
 * test that needs it creates it (`createAccountPnlRank`), fills it (`seedAccountPnlRank`) and may drop it
 * (`dropAccountPnlRank`) to see the fallback.
 */
const ACCOUNT_PNL_RANK_FIXTURE = `
  CREATE TABLE blast_infra_fixture.account_pnl_ranks (
    entity TEXT PRIMARY KEY,
    entity_kind TEXT NOT NULL CHECK (entity_kind IN ('account', 'wallet')),
    listed BOOLEAN NOT NULL,
    -- An entity without a figure (a book infra could not read) still has a row: its figures and ranks are null together.
    realized_usd NUMERIC,
    unrealized_usd NUMERIC,
    total_usd NUMERIC,
    realized_rank BIGINT,
    total_rank BIGINT,
    complete BOOLEAN NOT NULL,
    wallets INT NOT NULL,
    as_of_ms BIGINT,
    -- Not read here.
    as_of_checkpoint BIGINT NOT NULL DEFAULT 1,
    CHECK (num_nonnulls(realized_usd, unrealized_usd, total_usd, realized_rank, total_rank) IN (0, 5)),
    CHECK (total_usd = realized_usd + unrealized_usd),
    CHECK (entity_kind = 'account' OR NOT listed)
  );
  CREATE INDEX account_pnl_ranks_total ON blast_infra_fixture.account_pnl_ranks (total_rank, entity);
  CREATE INDEX account_pnl_ranks_realized ON blast_infra_fixture.account_pnl_ranks (realized_rank, entity);
  ALTER TABLE blast_infra_fixture.account_pnl_ranks OWNER TO blast_indexer;
  CREATE VIEW chain_read_v1.account_pnl_rank AS
    SELECT entity, entity_kind, listed, realized_usd, unrealized_usd, total_usd, realized_rank, total_rank, complete, wallets, as_of_ms, as_of_checkpoint
    FROM blast_infra_fixture.account_pnl_ranks;
  ALTER VIEW chain_read_v1.account_pnl_rank OWNER TO blast_indexer;
  REVOKE ALL ON chain_read_v1.account_pnl_rank FROM PUBLIC;
  GRANT SELECT ON chain_read_v1.account_pnl_rank TO blast_web, blast_replica;
`;

/** One ranked entity: an account (its id) or a lone wallet (its address). */
export type AccountPnlRankEntity = Readonly<{
  entity: string;
  entity_kind?: "account" | "wallet";
  listed?: boolean;
  /** Null: infra has no figure for it, so its other figures and both ranks are null too. */
  realized_usd: string | null;
  unrealized_usd?: string;
  complete?: boolean;
  as_of_ms: number | null;
}>;

export async function createAccountPnlRank(admin: Pool): Promise<void> {
  await admin.query(ACCOUNT_PNL_RANK_FIXTURE);
}

/**
 * Replaces the ranking with `rows`, both ranks as the contract defines them: 1 + the number of entities with
 * a strictly greater figure (`rank()` descending), so ties share a rank; null without a figure.
 */
export async function seedAccountPnlRank(admin: Pool, rows: readonly AccountPnlRankEntity[]): Promise<void> {
  const values = rows.map((row) => ({
    entity: row.entity, entity_kind: row.entity_kind ?? "account", listed: row.listed ?? (row.entity_kind ?? "account") === "account",
    realized_usd: row.realized_usd, unrealized_usd: row.realized_usd === null ? null : row.unrealized_usd ?? "0", complete: row.complete ?? true,
    as_of_ms: row.as_of_ms,
  }));
  await admin.query("TRUNCATE blast_infra_fixture.account_pnl_ranks");
  await admin.query(`INSERT INTO blast_infra_fixture.account_pnl_ranks
      (entity, entity_kind, listed, realized_usd, unrealized_usd, total_usd, realized_rank, total_rank, complete, wallets, as_of_ms)
    SELECT r.entity, r.entity_kind, r.listed, r.realized_usd, r.unrealized_usd, r.realized_usd + r.unrealized_usd,
      CASE WHEN r.realized_usd IS NOT NULL THEN rank() OVER (ORDER BY r.realized_usd DESC NULLS LAST) END,
      CASE WHEN r.realized_usd IS NOT NULL THEN rank() OVER (ORDER BY r.realized_usd + r.unrealized_usd DESC NULLS LAST) END,
      r.complete, 1, r.as_of_ms
    FROM jsonb_to_recordset($1::jsonb) AS r(entity text, entity_kind text, listed boolean, realized_usd numeric,
      unrealized_usd numeric, complete boolean, as_of_ms bigint)`, [JSON.stringify(values)]);
}

/** blast-infra rolls the board's ranking back: the view and its table are gone. */
export async function dropAccountPnlRank(admin: Pool): Promise<void> {
  await admin.query(`DROP VIEW IF EXISTS chain_read_v1.account_pnl_rank;
    DROP TABLE IF EXISTS blast_infra_fixture.account_pnl_ranks`);
}
