import assert from "node:assert/strict";
import test from "node:test";
import { writeFile } from "node:fs/promises";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { happeningDatabase } from "@blast/server/modules/social/happening/runtime.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { createTopCoinCounts } from "@blast/server/modules/social/happening/top-coin-counts.ts";
import { TOP_COIN_COUNTS_SERVICES_SQL, TOP_COIN_COUNTS_SQL, readTopCoins } from "@blast/server/modules/social/happening/top-coins.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { CLOCK, MARKET_CHECKPOINT, NOW, PER_COIN_SQL, SMALL_SCALE, coin, planNodes, readPerCoin, readSetBased, registerCoins, seedTopCoins, serveBalancesInThreeParts, type PlanNode } from "../../../../test/fixtures/modules/social/top-coins.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;

test("only Top coins counts disable JIT, including after a failed count on a reused replica connection", {
  skip: databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set",
  timeout: 60_000,
}, async () => {
  const database = await freshTestDatabase();
  const replica = createPool(urlAs(database.url, "blast_replica"), { max: 1 });
  try {
    await replica.query("SET jit = on");
    const db = happeningDatabase(replica);
    assert.ok(db.countReader);
    const probe = "SELECT current_setting('jit') AS jit, pg_backend_pid() AS pid";
    const before = (await db.read(probe)).rows[0];
    assert.equal(before.jit, "on");
    assert.deepEqual((await db.countReader.read(probe)).rows[0], { ...before, jit: "off" });
    assert.deepEqual((await db.read(probe)).rows[0], before);
    await assert.rejects(db.countReader.read("SELECT 1 / $1::integer", [0]), { code: "22012" });
    assert.deepEqual((await db.read(probe)).rows[0], before);
  } finally {
    await replica.end();
    await database.drop();
  }
});

/** The most rows any join of the window's trades with the holders gives, those its filter drops included. */
function mostJoined(plan: PlanNode): number {
  const joins = planNodes(plan).filter((node) => {
    const below = planNodes(node).slice(1);
    return /Join|Nested Loop/.test(node["Node Type"]) && below.some((child) => child["CTE Name"] === "holding") && below.some((child) => child["Relation Name"] === "activity");
  });
  assert.ok(joins.length > 0, "the plan joins the trades to the holders");
  return Math.max(...joins.map((node) => (node["Actual Rows"] + (node["Rows Removed by Join Filter"] ?? 0)) * node["Actual Loops"]));
}

test("set-based Top coins preserves per-coin counts, boundaries and price eligibility as the replica role", {
  skip: databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set",
  timeout: 120_000,
}, async () => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const replica = createRuntimePool(urlAs(database.url, "blast_replica"), {
    max: 1, connectionTimeoutMs: 5000, idleInTransactionMs: 5000, idleTimeoutMs: 1000, lockTimeoutMs: 2000, statementTimeoutMs: 60_000,
  }, "top-coins-aggregate-test");
  const values = [CLOCK, NOW, MARKET_CHECKPOINT];
  const explain = async (sql: string): Promise<{ Plan: PlanNode }> =>
    (await replica.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, values)).rows[0]["QUERY PLAN"][0];
  try {
    await seedTopCoins(admin);
    const actual = await readSetBased(replica, TOP_COIN_COUNTS_SQL);
    assert.deepEqual(actual, await readPerCoin(replica));
    assert.deepEqual(await readSetBased(replica, TOP_COIN_COUNTS_SERVICES_SQL), actual, "an empty service list changes nothing");
    assert.equal(actual.length, 65, "fresh positive coins plus SUI, excluding zero/stale/future prices");
    const countsOf = (type: string) => {
      const row = actual.find((candidate) => candidate.coin_type === type);
      return [row?.buyers_24h, row?.holders];
    };
    // 256 accounts of two wallets each: 128 public ones count once, 128 private ones as 256 wallets.
    assert.deepEqual(countsOf(coin(0)), [2, 382], "the public pair and the trade at the clock buy; two empty balances do not hold");
    assert.deepEqual(countsOf(coin(1)), [348, 384], "a private wallet that sold $20 of its $60 is no buyer");
    assert.deepEqual(countsOf(coin(2)), [128, 128], "$30 in each wallet reaches $50 only where the two are one public account's");
    assert.deepEqual(countsOf(SOCIAL_TRADE_BASE_COINS.sui), [null, null]);
    assert.equal((await readTopCoins(happeningDatabase(replica), { clockMs: CLOCK, nowMs: NOW, marketCheckpoint: MARKET_CHECKPOINT, walletServices: false }, createTopCoinCounts({ budgetMs: 60_000 })))?.trending.length, 50);

    const plans: Record<string, { Plan: PlanNode }> = { per_coin: await explain(PER_COIN_SQL), set_based: await explain(TOP_COIN_COUNTS_SQL) };
    await admin.query("UPDATE blast_infra_fixture.prices SET usd_price = 0 WHERE coin_type <> $1", [coin(0)]);
    await admin.query("ANALYZE blast_infra_fixture.prices");
    assert.deepEqual(await readSetBased(replica, TOP_COIN_COUNTS_SQL), await readPerCoin(replica));
    plans.per_coin_one = await explain(PER_COIN_SQL);
    plans.set_based_one = await explain(TOP_COIN_COUNTS_SQL);
    if (process.env.TOP_COINS_PLAN_OUTPUT) await writeFile(process.env.TOP_COINS_PLAN_OUTPUT, JSON.stringify({ fixture: SMALL_SCALE, plans }, null, 2) + "\n");

    // Every balance and every trade in the window, once each, and no step that multiplies them.
    const { rows: [read_once] } = await admin.query(`SELECT (SELECT count(*) FROM blast_infra_fixture.coin_balances)::int
      + (SELECT count(*) FROM blast_infra_fixture.activity WHERE timestamp_ms > $1::bigint - 86400000 AND timestamp_ms <= $1::bigint)::int AS rows`, [CLOCK]);
    for (const name of ["set_based", "set_based_one"]) {
      const nodes = planNodes(plans[name]!.Plan);
      const namedScans = nodes.filter((node) => node["CTE Name"] === "named");
      assert.ok(namedScans.length > 0 && namedScans.every((node) => node["Actual Loops"] === 1), `${name}: the named wallets are joined as one set, never read again per holder or trade`);
      const activity = nodes.filter((node) => node["Relation Name"] === "activity" || node["Index Name"]?.startsWith("top_coins_activity"));
      assert.ok(activity.length > 0 && activity.every((node) => node["Node Type"] !== "Seq Scan"), `${name}: trades are read through an activity index`);
      const largest = Math.max(...nodes.map((node) => node["Actual Rows"] * node["Actual Loops"] + (node["Rows Removed by Join Filter"] ?? 0) * node["Actual Loops"]));
      assert.ok(largest <= read_once.rows, `${name}: no step handles more rows than the balances and the window's trades together, got ${largest}`);
    }
  } finally {
    await Promise.all([admin.end(), replica.end()]);
    await database.drop();
  }
});

test("Top coins matches each trade to its own holder, never to every holder of its coin", {
  skip: databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set",
  timeout: 60_000,
}, async (t) => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const replica = createRuntimePool(urlAs(database.url, "blast_replica"), {
    max: 1, connectionTimeoutMs: 5000, idleInTransactionMs: 5000, idleTimeoutMs: 1000, lockTimeoutMs: 2000, statementTimeoutMs: 30_000,
  }, "top-coins-join-test");
  const joined = async (sql: string) =>
    mostJoined((await replica.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, [CLOCK, NOW, MARKET_CHECKPOINT])).rows[0]["QUERY PLAN"][0].Plan);
  try {
    // Small tables, which ANALYZE reads whole, so the planner's figures are the same in every run.
    await seedTopCoins(admin, { accounts: 200, linkedPerCoin: 50, unlinkedPerCoin: 50, otherTrades: 1_000, otherBalances: 1_000 });
    const { rows: [window] } = await admin.query("SELECT count(*)::int AS trades FROM blast_infra_fixture.activity WHERE timestamp_ms > $1::bigint - 86400000", [CLOCK]);
    for (const sql of [TOP_COIN_COUNTS_SQL, TOP_COIN_COUNTS_SERVICES_SQL]) {
      const pairs = await joined(sql);
      assert.ok(pairs <= window.trades, `one holder a trade at most, got ${pairs} pairs of ${window.trades} trades`);
      // Reported, not required, as it is the planner's choice: the same query with the subquery open to it, about 50 times as many pairs when written.
      const open = sql.replace("OFFSET 0\n  ) t", "\n  ) t");
      assert.notEqual(open, sql);
      t.diagnostic(`${pairs} pairs of ${window.trades} trades; ${await joined(open)} without OFFSET 0`);
    }
  } finally {
    await Promise.all([admin.end(), replica.end()]);
    await database.drop();
  }
});

test("Top coins reads only the counted coins' balances, whichever of blast-infra's tables serves them", {
  skip: databaseUrl ? false : "MISSION_CONTROL_TEST_DATABASE_URL is not set",
  timeout: 60_000,
}, async () => {
  const database = await freshTestDatabase();
  const admin = createPool(database.url, { max: 1 });
  const replica = createRuntimePool(urlAs(database.url, "blast_replica"), {
    max: 1, connectionTimeoutMs: 5000, idleInTransactionMs: 5000, idleTimeoutMs: 30_000, lockTimeoutMs: 2000, statementTimeoutMs: 30_000,
  }, "top-coins-balances-test");
  try {
    await seedTopCoins(admin, { accounts: 200, linkedPerCoin: 50, unlinkedPerCoin: 50, otherTrades: 1_000, otherBalances: 20_000 });
    const expected = await readPerCoin(replica);
    const counted = expected.filter((row) => row.holders !== null).map((row) => row.coin_type);
    await serveBalancesInThreeParts(admin);
    for (const servedFrom of ["balances", "sale_coin_balances"] as const) {
      await registerCoins(admin, servedFrom);
      const { rows: [own] } = await admin.query(`SELECT (SELECT count(*)::int FROM infra.balances WHERE coin_type = ANY($1::text[])) AS balances,
        (SELECT count(*)::int FROM infra.sale_coin_balances WHERE coin_type = ANY($1::text[])) AS sale_coin_balances`, [counted]);
      for (const sql of [TOP_COIN_COUNTS_SQL, TOP_COIN_COUNTS_SERVICES_SQL]) {
        assert.deepEqual(await readSetBased(replica, sql), expected, `the same counts from ${servedFrom}`);
        // Without the choice to read a small table whole, what is left to read is what the query asks for.
        await replica.query("SET enable_seqscan = off");
        const plan: PlanNode = (await replica.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, [CLOCK, NOW, MARKET_CHECKPOINT])).rows[0]["QUERY PLAN"][0].Plan;
        await replica.query("RESET enable_seqscan");
        // An underestimated list of public wallets must never be scanned once per balance.
        const names = planNodes(plan).filter((node) => node["CTE Name"] === "named");
        assert.ok(names.length > 0 && names.every((scan) => scan["Actual Loops"] <= 1), `names read as a set from ${servedFrom}`);
        for (const table of ["balances", "sale_coin_balances"] as const) {
          const scans = planNodes(plan).filter((node) => node["Relation Name"] === table);
          assert.ok(scans.length > 0, `the plan knows ${table}`);
          // The query reads a coin at a time: one scan a counted coin, or none where the view leaves the table out.
          assert.ok(scans.every((scan) => [0, counted.length].includes(scan["Actual Loops"])), `${table} is read once a counted coin, from ${servedFrom}`);
          const read = scans.reduce((rows, scan) => rows + (scan["Actual Rows"] + (scan["Rows Removed by Filter"] ?? 0)) * scan["Actual Loops"], 0);
          assert.ok(read <= own[table] + 1, `${table}: ${read} rows read, of which ${own[table]} are the counted coins'`);
          if (table === servedFrom) assert.ok(read > 0, `the balances come from ${servedFrom}`);
        }
      }
    }
  } finally {
    await Promise.all([admin.end(), replica.end()]);
    await database.drop();
  }
});
