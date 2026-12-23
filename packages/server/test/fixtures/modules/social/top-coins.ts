import type { Pool } from "pg";

import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { PUBLIC_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { TOP_COINS_MARKET_SQL } from "@blast/server/modules/social/happening/top-coins.ts";
import { useFixtureClock } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { seedChainRead, type ChainPresaleRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";

export const NOW = 1_790_000_000_000;
export const CLOCK = NOW - 60_000;
export const MARKET_CHECKPOINT = 1_000_000;
const DAY = 86_400_000;
export const hex = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
export const coin = (n: number) => `${hex(10_000 + n)}::coin::TEST`;

/** A migrated sale whose coin has nine decimals, so `balance` atoms at a price of $2 are `balance * 2 / 1e9` dollars. */
export function sale(n: number): ChainPresaleRow {
  return {
    presale_id: hex(10_000 + n), sale_token: coin(n), quote_type: SOCIAL_TRADE_BASE_COINS.sui,
    sale_symbol: "TEST", sale_name: `Test ${n}`, sale_icon_url: "https://example.test/coin.png", sale_decimals: 9,
    quote_symbol: "SUI", quote_decimals: 9, lifecycle: "migrated", start_ms: 0, end_ms: 1,
    raise_target: "100", min_commitment: "1", wallet_cap: null, total_commitments: "100",
    participants: 1, venue: "cetus", pool_id: null, updated_checkpoint: 1,
  };
}

/** The counts' definition read one coin at a time: the reference the set-based query must equal. */
export const PER_COIN_SQL = `SELECT market.* FROM (WITH shown AS MATERIALIZED (
  SELECT p.sale_token AS coin_type, p.presale_id, p.sale_name AS name, p.sale_symbol AS symbol, p.sale_icon_url AS icon_url,
    coalesce(trust.verified_team, false) AS verified_team, p.sale_decimals
  FROM ${PUBLIC_PRESALES} p LEFT JOIN social_sale_trust trust ON trust.presale_id = p.presale_id WHERE p.lifecycle = 'migrated'
  UNION ALL SELECT '${SOCIAL_TRADE_BASE_COINS.sui}', NULL, 'Sui', 'SUI', NULL, false, NULL
), public_names AS MATERIALIZED (
  SELECT o.address, o.account_id::text AS name FROM social_wallet_owners o JOIN social_accounts s ON s.account_id = o.account_id
  WHERE s.privacy = 'public' AND s.sharing_since <= to_timestamp($2::bigint / 1000.0) AND o.linked_at <= to_timestamp($2::bigint / 1000.0)
)
SELECT c.coin_type, c.presale_id, c.name, c.symbol, c.icon_url, c.verified_team, trim_scale(pr.usd_price)::text AS price_usd,
  (SELECT trim_scale(ph.usd_price)::text FROM chain_read_v1.price_history ph
    WHERE ph.coin_type = c.coin_type AND ph.resolution = '5m'
      AND ph.bucket_ms > $1::bigint - 90000000 AND ph.bucket_ms <= $1::bigint - ${DAY} AND ph.as_of_ms <= $1::bigint - ${DAY}
    ORDER BY ph.bucket_ms DESC LIMIT 1) AS price_24h_usd,
  CASE WHEN c.presale_id IS NOT NULL THEN counted.buyers END AS buyers_24h,
  CASE WHEN c.presale_id IS NOT NULL THEN counted.holders END AS holders
FROM shown c JOIN chain_read_v1.prices pr ON pr.coin_type = c.coin_type
CROSS JOIN LATERAL (
  SELECT count(*)::int AS holders, (count(*) FILTER (WHERE traded.net >= 50 AND NOT traded.unproven))::int AS buyers
  FROM (SELECT coalesce(pn.name, b.owner) AS name
    FROM chain_read_v1.coin_balances b LEFT JOIN public_names pn ON pn.address = b.owner
    WHERE b.coin_type = c.coin_type AND b.balance > 0
    GROUP BY 1 HAVING sum(b.balance / 10::numeric ^ c.sale_decimals) * pr.usd_price >= 50) held
  LEFT JOIN (SELECT coalesce(pn.name, a.actor) AS name, sum(CASE WHEN a.kind = 'trade_buy' THEN a.usd_value
        ELSE -coalesce(a.usd_value, a.coin_amount / 10::numeric ^ c.sale_decimals * pr.usd_price) END) AS net,
      bool_or(a.kind = 'trade_sell' AND a.usd_value IS NULL AND a.coin_amount IS NULL) AS unproven
    FROM chain_read_v1.activity a LEFT JOIN public_names pn ON pn.address = a.actor
    WHERE a.coin_type = c.coin_type AND a.kind IN ('trade_buy', 'trade_sell')
      AND a.timestamp_ms > $1::bigint - ${DAY} AND a.timestamp_ms <= $1::bigint AND a.checkpoint <= $3::bigint
    GROUP BY 1) traded ON traded.name = held.name
) counted
WHERE pr.usd_price > 0 AND pr.as_of_ms >= $2::bigint - ${PORTFOLIO_PRICE_MAX_AGE_MS} AND pr.as_of_ms <= $2::bigint) market`;

export type TopCoinsScale = Readonly<{
  /** Account `k` owns wallets `k` and `k + accounts`; odd accounts are public, even ones private. */
  accounts: number;
  /** Wallets of those accounts that hold and trade each coin: the pairs of the first half as many accounts. */
  linkedPerCoin: number;
  /** Wallets linked to nothing that hold and trade each coin. */
  unlinkedPerCoin: number;
  /** Trades in the window of coins Top coins does not count, and as many older ones of the coins it does. */
  otherTrades: number;
  /** Balances of coins Top coins does not count. */
  otherBalances: number;
}>;

export const SMALL_SCALE: TopCoinsScale = { accounts: 1000, linkedPerCoin: 512, unlinkedPerCoin: 0, otherTrades: 60_000, otherBalances: 60_000 };

/**
 * 64 counted coins at $2 (0 to 63), one without a price (64), one stale (65), one from the future (66), and SUI.
 * Every wallet of coins 1 to 63 buys $60; every seventh also sells $20, half of them without a dollar value. An even
 * coin's wallets hold $30 each, so only a public account's pair reaches $50; every other wallet holds $60. Coin 0
 * carries the boundary trades and two empty balances (both wallets of private account 2).
 */
export async function seedTopCoins(admin: Pool, scale: TopCoinsScale = SMALL_SCALE): Promise<void> {
  const half = scale.linkedPerCoin / 2;
  const each = scale.linkedPerCoin + scale.unlinkedPerCoin;
  const wallet = `'0x' || lpad(to_hex(CASE WHEN i <= ${half} THEN i WHEN i <= ${scale.linkedPerCoin} THEN i - ${half} + ${scale.accounts} ELSE 10000000 + i END), 64, '0')`;
  const coinType = "'0x' || lpad(to_hex(10000 + c), 64, '0') || '::coin::TEST'";
  await seedChainRead(admin, {
    presales: Array.from({ length: 67 }, (_, n) => sale(n)),
    prices: [
      ...Array.from({ length: 67 }, (_, n) => ({ coin_type: coin(n), usd_price: n === 64 ? "0" : "2", as_of_ms: n === 65 ? NOW - PORTFOLIO_PRICE_MAX_AGE_MS - 1 : n === 66 ? NOW + 1 : NOW, source: "pool" as const })),
      { coin_type: SOCIAL_TRADE_BASE_COINS.sui, usd_price: "3", as_of_ms: NOW, source: "pyth" },
    ],
  });
  await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, privacy, sharing_since)
    SELECT md5('aggregate-' || i)::uuid, 'did:privy:aggregate-' || i, 'aggregate_' || i,
      CASE WHEN i % 2 = 1 THEN 'public' ELSE 'private' END, CASE WHEN i % 2 = 1 THEN to_timestamp(($2::bigint - 30 * ${DAY}::bigint) / 1000.0) END
    FROM generate_series(1, $1::int) i`, [scale.accounts, NOW]);
  await admin.query(`INSERT INTO social_account_wallets (address, account_id, verified_at)
    SELECT '0x' || lpad(to_hex(i), 64, '0'), md5('aggregate-' || (1 + (i - 1) % $1::int))::uuid, to_timestamp(($2::bigint - 30 * ${DAY}::bigint) / 1000.0)
    FROM generate_series(1, 2 * $1::int) i`, [scale.accounts, NOW]);
  const trades = (select: string, from: string, values: unknown[]) => admin.query(`INSERT INTO blast_infra_fixture.activity
    (checkpoint, tx_slot, event_slot, part, timestamp_ms, digest, kind, product, actor, tx_sender, coin_type, quote_type, quote_amount, usd_value, coin_amount)
    SELECT ${select} FROM ${from}`, values);
  await trades(`c, i, s, 0, $1::bigint - (c * 1009 + i * 137) % ${DAY}, 'aggregate', CASE WHEN s = 0 THEN 'trade_buy' ELSE 'trade_sell' END, 'market',
      ${wallet}, '0x0', ${coinType}, 'sui', 1, CASE WHEN s = 0 THEN 60 WHEN i % 2 = 0 THEN 20 END, CASE WHEN s = 1 THEN 10000000000 END`,
    `generate_series(1, 63) c CROSS JOIN generate_series(1, ${each}) i CROSS JOIN generate_series(0, 1) s WHERE s = 0 OR i % 7 = 0`, [CLOCK]);
  // What the read must step over: other coins' trades in the window, and the counted coins' older ones.
  await trades(`100 + i % 200, i, 0, 0, $1::bigint - (i * 137) % ${DAY}, 'other', 'trade_buy', 'market', ${wallet}, '0x0',
      '0x' || lpad(to_hex(90000 + i % 200), 64, '0') || '::coin::TEST', 'sui', 1, 60, NULL`, "generate_series(1, $2::int) i", [CLOCK, scale.otherTrades]);
  await trades(`400 + i % 63, i, 0, 0, $1::bigint - ${DAY} - (i * 137::bigint) % (20 * ${DAY}::bigint), 'older', 'trade_buy', 'market', ${wallet}, '0x0',
      '0x' || lpad(to_hex(10001 + i % 63), 64, '0') || '::coin::TEST', 'sui', 1, 60, NULL`, "generate_series(1, $2::int) i", [CLOCK, scale.otherTrades]);
  await trades(`checkpoint, 0, 0, 0, at, 'boundary', kind, 'market', '0x' || lpad(to_hex(actor), 64, '0'), '0x0', $1, 'sui', 1, usd, NULL`,
    `(VALUES (900000::bigint, $2::bigint - 1, 1, 'trade_buy', 30), (900001, $2::bigint - 1, ${scale.accounts + 1}, 'trade_buy', 30),
      (900002, $2::bigint - ${DAY}, 3, 'trade_buy', 60), (900003, $2::bigint, 4, 'trade_buy', 60),
      (900004, $2::bigint + 1, 5, 'trade_buy', 60), (${MARKET_CHECKPOINT + 1}, $2::bigint - 1, 6, 'trade_buy', 60),
      (900006, $2::bigint - 1, 7, 'trade_sell', 60)) AS edge(checkpoint, at, actor, kind, usd)`, [coin(0), CLOCK]);
  await admin.query(`INSERT INTO blast_infra_fixture.coin_balances (coin_type, owner, balance, updated_checkpoint)
    SELECT ${coinType}, ${wallet}, CASE WHEN c = 0 AND i IN (2, ${half + 2}) THEN 0 WHEN c > 0 AND c % 2 = 0 THEN 15000000000 ELSE 30000000000 END, 1
    FROM generate_series(0, 63) c CROSS JOIN generate_series(1, ${each}) i`);
  await admin.query(`INSERT INTO blast_infra_fixture.coin_balances (coin_type, owner, balance, updated_checkpoint)
    SELECT '0x' || lpad(to_hex(90000 + i % 200), 64, '0') || '::coin::TEST', '0x' || lpad(to_hex(i), 64, '0'), 30000000000, 1
    FROM generate_series(1, $1::int) i`, [scale.otherBalances]);
  // Production's activity indexes (blast-infra migrations); the fixture otherwise has only its primary keys.
  await admin.query("CREATE INDEX top_coins_activity_time ON blast_infra_fixture.activity (timestamp_ms DESC)");
  await admin.query("CREATE INDEX top_coins_activity_coin ON blast_infra_fixture.activity (coin_type, timestamp_ms DESC)");
  await admin.query("CREATE INDEX top_coins_activity_actor ON blast_infra_fixture.activity (actor, timestamp_ms DESC)");
  // Prices are read only while the chain tip is under 30 s old, and a slow run takes longer than that.
  await useFixtureClock(admin, NOW);
  await admin.query("ANALYZE");
}

/**
 * Serves the seeded balances as blast-infra does: `chain_read_v1.coin_balances` is a union of three tables, and a sale's
 * coin comes from `balances` once it is registered inside the holder coverage, else from `sale_coin_balances`. Both tables
 * hold every seeded balance in either case. Only the columns and keys the view reads.
 */
export async function serveBalancesInThreeParts(admin: Pool): Promise<void> {
  const covered = (type: string) => `SELECT 1 FROM infra.coins c JOIN infra.holder_coverage h ON c.created_checkpoint >= h.first_checkpoint WHERE c.coin_type = ${type}`;
  await admin.query(`CREATE SCHEMA infra;
    CREATE TABLE infra.coins (coin_type TEXT PRIMARY KEY, created_checkpoint BIGINT NOT NULL);
    CREATE TABLE infra.holder_coverage (first_checkpoint BIGINT NOT NULL);
    CREATE TABLE infra.sale_coins (coin_type TEXT PRIMARY KEY);
    CREATE TABLE infra.balances (coin_type TEXT, owner TEXT, balance NUMERIC NOT NULL, updated_checkpoint BIGINT NOT NULL, PRIMARY KEY (coin_type, owner));
    CREATE TABLE infra.sale_coin_balances (LIKE infra.balances INCLUDING ALL);
    CREATE TABLE infra.tracked_coin_holders (coin_type TEXT PRIMARY KEY);
    CREATE TABLE infra.tracked_coin_balances (LIKE infra.balances INCLUDING ALL);
    CREATE INDEX tracked_coin_balances_rank ON infra.tracked_coin_balances (coin_type, balance DESC, owner);
    INSERT INTO infra.holder_coverage VALUES (1000);
    INSERT INTO infra.balances SELECT coin_type, owner, balance, updated_checkpoint FROM blast_infra_fixture.coin_balances;
    INSERT INTO infra.sale_coin_balances SELECT * FROM infra.balances WHERE balance > 0;
    INSERT INTO infra.sale_coins SELECT DISTINCT coin_type FROM infra.balances;
    INSERT INTO infra.tracked_coin_holders VALUES ('tracked');
    INSERT INTO infra.tracked_coin_balances SELECT 'tracked', 'owner-' || i, i, 1 FROM generate_series(1, 2000) i;
    CREATE OR REPLACE VIEW chain_read_v1.coin_balances AS
    SELECT s.coin_type, s.owner, s.balance, s.updated_checkpoint
    FROM infra.sale_coin_balances s
    WHERE NOT EXISTS (${covered("s.coin_type")})
    UNION ALL
    SELECT b.coin_type, b.owner, b.balance, b.updated_checkpoint
    FROM infra.balances b
    JOIN infra.coins c ON c.coin_type = b.coin_type
    JOIN infra.holder_coverage h ON c.created_checkpoint >= h.first_checkpoint
    WHERE b.balance > 0
    UNION ALL
    SELECT th.coin_type, t.owner, t.balance, t.updated_checkpoint
    FROM infra.tracked_coin_holders th
    CROSS JOIN LATERAL (SELECT t.owner, t.balance, t.updated_checkpoint FROM infra.tracked_coin_balances t
      WHERE t.coin_type = th.coin_type ORDER BY t.balance DESC, t.owner LIMIT 1000) t
    WHERE NOT EXISTS (${covered("th.coin_type")}) AND NOT EXISTS (SELECT 1 FROM infra.sale_coins s WHERE s.coin_type = th.coin_type);
    GRANT USAGE ON SCHEMA infra TO blast_indexer;
    GRANT SELECT ON ALL TABLES IN SCHEMA infra TO blast_indexer`);
}

/** Registers every seeded coin inside the holder coverage (its balances come from `balances`) or before it (from `sale_coin_balances`). */
export async function registerCoins(admin: Pool, servedFrom: "balances" | "sale_coin_balances"): Promise<void> {
  await admin.query("TRUNCATE infra.coins");
  await admin.query("INSERT INTO infra.coins SELECT coin_type, $1::bigint FROM infra.sale_coins", [servedFrom === "balances" ? 1000 : 1]);
  await admin.query("ANALYZE");
}

export type PlanNode = Readonly<{
  "Node Type": string; "Relation Name"?: string; "Index Name"?: string; "CTE Name"?: string; "Subplan Name"?: string;
  "Actual Rows": number; "Actual Loops": number; "Rows Removed by Join Filter"?: number; "Rows Removed by Filter"?: number;
  Plans?: readonly PlanNode[];
}>;

/** Every node of an `EXPLAIN (FORMAT JSON)` plan, the root first. */
export function planNodes(node: PlanNode): readonly PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(planNodes)];
}

/** The market rows with one counts read, by coin type, in the reference's shape: SUI, which has no counts, keeps null ones. */
export async function readSetBased(replica: Pool, countsSql: string): Promise<readonly Record<string, unknown>[]> {
  const market = (await replica.query(TOP_COINS_MARKET_SQL, [CLOCK, NOW])).rows;
  const counts = new Map((await replica.query(countsSql, [CLOCK, NOW, MARKET_CHECKPOINT])).rows.map(({ coin_type, ...row }) => [coin_type, row]));
  return byCoin(market.map((row) => ({ ...row, ...(counts.get(row.coin_type) ?? { buyers_24h: null, holders: null }) })));
}

export const readPerCoin = async (replica: Pool) => byCoin((await replica.query(PER_COIN_SQL, [CLOCK, NOW, MARKET_CHECKPOINT])).rows);

const byCoin = <Row extends { coin_type: string }>(rows: Row[]): Row[] => rows.sort((a, b) => a.coin_type.localeCompare(b.coin_type));
