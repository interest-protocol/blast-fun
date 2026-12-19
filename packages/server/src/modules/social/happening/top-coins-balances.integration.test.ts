import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { TOP_COINS_SQL } from "@blast/server/modules/social/happening/top-coins.ts";
import { seedChainRead, type ChainPresaleRow } from "../../../../../core/test/fixtures/modules/database/chain-read-rows.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;
const NOW = 1_790_000_000_000;
const CLOCK = NOW - 60_000;
const COUNTED = 9;
const hex = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const coin = (n: number) => `${hex(10_000 + n)}::coin::TEST`;

const sale = (n: number): ChainPresaleRow => ({
  presale_id: hex(10_000 + n), sale_token: coin(n), quote_type: SOCIAL_TRADE_BASE_COINS.sui,
  sale_symbol: "TEST", sale_name: `Test ${n}`, sale_icon_url: "https://example.test/coin.png", sale_decimals: 9,
  quote_symbol: "SUI", quote_decimals: 9, lifecycle: "migrated", start_ms: 0, end_ms: 1,
  raise_target: "100", min_commitment: "1", wallet_cap: null, total_commitments: "100",
  participants: 1, venue: "cetus", pool_id: null, updated_checkpoint: 1,
});

/** The same query with the holders counted as before: every balance joined to the counted coins. */
const JOINED_SQL = TOP_COINS_SQL.replace(/holders AS \([^]*?\n\)/, `holders AS (
  SELECT c.coin_key, count(DISTINCT o.account_id)::int AS total
  FROM chain_read_v1.coin_balances b
  JOIN counted_coins c ON c.coin_type = b.coin_type
  JOIN social_wallet_owners o ON o.address = b.owner
  WHERE b.balance > 0
  GROUP BY c.coin_key
)`);

type PlanNode = Readonly<{
  "Node Type": string; "Relation Name"?: string; "Actual Rows": number; "Actual Loops": number; "Rows Removed by Filter"?: number; Plans?: readonly PlanNode[];
}>;
const planNodes = (node: PlanNode): readonly PlanNode[] => [node, ...(node.Plans ?? []).flatMap(planNodes)];

/**
 * 200 accounts of two wallets. Each counted coin `c` is held by 50 of them in both wallets, by 10 + c more in one, by
 * 50 wallets linked to nobody, and at zero by 5 more accounts. 20,000 balances are of 200 coins Top coins does not count.
 */
async function seed(admin: Pool): Promise<void> {
  await seedChainRead(admin, {
    presales: Array.from({ length: COUNTED }, (_, n) => sale(n)),
    prices: [
      ...Array.from({ length: COUNTED }, (_, n) => ({ coin_type: coin(n), usd_price: "2", as_of_ms: NOW, source: "pool" as const })),
      { coin_type: SOCIAL_TRADE_BASE_COINS.sui, usd_price: "3", as_of_ms: NOW, source: "pyth" },
    ],
  });
  await admin.query(`INSERT INTO social_accounts (account_id, privy_did, callsign, privacy, sharing_since)
    SELECT md5('balances-' || i)::uuid, 'did:privy:balances-' || i, 'balances_' || i, 'private', NULL FROM generate_series(1, 200) i`);
  await admin.query(`INSERT INTO social_account_wallets (address, account_id, verified_at)
    SELECT '0x' || lpad(to_hex(i), 64, '0'), md5('balances-' || (1 + (i - 1) % 200))::uuid, now() FROM generate_series(1, 400) i`);
  await admin.query(`INSERT INTO blast_infra_fixture.coin_balances (coin_type, owner, balance, updated_checkpoint)
    SELECT '0x' || lpad(to_hex(10000 + c), 64, '0') || '::coin::TEST', '0x' || lpad(to_hex(held.wallet), 64, '0'), held.balance, 1
    FROM generate_series(0, ${COUNTED - 1}) c CROSS JOIN LATERAL (
      SELECT i AS wallet, 1 AS balance FROM generate_series(1, 60 + c) i
      UNION ALL SELECT 200 + i, 1 FROM generate_series(1, 50) i
      UNION ALL SELECT 10000000 + i, 1 FROM generate_series(1, 50) i
      UNION ALL SELECT 100 + i, 0 FROM generate_series(1, 5) i) held`);
  await admin.query(`INSERT INTO blast_infra_fixture.coin_balances (coin_type, owner, balance, updated_checkpoint)
    SELECT '0x' || lpad(to_hex(90000 + i % 200), 64, '0') || '::coin::TEST', '0x' || lpad(to_hex(i), 64, '0'), 1, 1 FROM generate_series(1, 20000) i`);
}

/**
 * Serves the seeded balances as blast-infra does: `chain_read_v1.coin_balances` is a union of three tables, and a sale's
 * coin comes from `balances` once it is registered inside the holder coverage, else from `sale_coin_balances`. Both tables
 * hold every seeded balance in either case. Only the columns and keys the view reads.
 */
async function serveBalancesInThreeParts(admin: Pool): Promise<void> {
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

test("Top coins reads only the counted coins' balances, with the same counts as joining them all", {
  skip: databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set",
  timeout: 60_000,
}, async (t) => {
  assert.notEqual(JOINED_SQL, TOP_COINS_SQL);
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const replica = createRuntimePool(urlAs(database.url, "blast_replica"), {
    max: 1, connectionTimeoutMs: 5000, idleInTransactionMs: 5000, idleTimeoutMs: 30_000, lockTimeoutMs: 2000, statementTimeoutMs: 30_000,
  }, "top-coins-balances-test");
  const values = [CLOCK, NOW, 1_000_000];
  const rowsOf = async (sql: string) => (await replica.query<{ coin_type: string; holders: number | null }>(sql, values)).rows.sort((a, b) => a.coin_type.localeCompare(b.coin_type));
  const scansOf = async (sql: string, table: string) => {
    // Without the choice to read a small table whole, what is left to read is what the query asks for.
    await replica.query("SET enable_seqscan = off");
    const plan: PlanNode = (await replica.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, values)).rows[0]["QUERY PLAN"][0].Plan;
    await replica.query("RESET enable_seqscan");
    const scans = planNodes(plan).filter((node) => node["Relation Name"] === table);
    return { scans, read: scans.reduce((rows, scan) => rows + (scan["Actual Rows"] + (scan["Rows Removed by Filter"] ?? 0)) * scan["Actual Loops"], 0) };
  };
  try {
    await seed(admin);
    const expected = await rowsOf(JOINED_SQL);
    assert.deepEqual(
      new Map(expected.map((row) => [row.coin_type, row.holders])),
      new Map([[SOCIAL_TRADE_BASE_COINS.sui, null], ...Array.from({ length: COUNTED }, (_, n) => [coin(n), 60 + n] as const)]),
      "two wallets of one account count once; empty balances and unlinked wallets do not count",
    );
    await serveBalancesInThreeParts(admin);
    for (const servedFrom of ["balances", "sale_coin_balances"] as const) {
      await admin.query("TRUNCATE infra.coins");
      await admin.query("INSERT INTO infra.coins SELECT coin_type, $1::bigint FROM infra.sale_coins", [servedFrom === "balances" ? 1000 : 1]);
      await admin.query("ANALYZE");
      assert.deepEqual(await rowsOf(TOP_COINS_SQL), expected, `the same rows from ${servedFrom}`);
      assert.deepEqual(await rowsOf(JOINED_SQL), expected);
      for (const table of ["balances", "sale_coin_balances"] as const) {
        const { rows: [own] } = await admin.query<{ rows: number }>(`SELECT count(*)::int AS rows FROM infra.${table} WHERE coin_type = ANY($1::text[])`, [Array.from({ length: COUNTED }, (_, n) => coin(n))]);
        const { scans, read } = await scansOf(TOP_COINS_SQL, table);
        assert.ok(scans.length > 0, `the plan knows ${table}`);
        // The query reads a coin at a time: one scan a counted coin, or none where the view leaves the table out.
        assert.ok(scans.every((scan) => [0, COUNTED].includes(scan["Actual Loops"])), `${table} is read once a counted coin, from ${servedFrom}`);
        assert.ok(read <= own!.rows + 1, `${table}: ${read} rows read, of which ${own!.rows} are the counted coins'`);
        if (table === servedFrom) {
          assert.ok(read > 0, `the balances come from ${servedFrom}`);
          t.diagnostic(`${table}: ${read} rows read; ${(await scansOf(JOINED_SQL, table)).read} when every balance is joined`);
        }
      }
    }
  } finally {
    await Promise.all([admin.end(), replica.end()]);
    await database.drop();
  }
});
