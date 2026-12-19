import assert from "node:assert/strict";
import test from "node:test";
import { writeFile } from "node:fs/promises";

import { createPool, createRuntimePool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import { createTopCoinCounts } from "@blast/server/modules/social/happening/top-coin-counts.ts";
import {
  TOP_COIN_COUNTS_BY_COIN_SERVICES_SQL, TOP_COIN_COUNTS_BY_COIN_SQL, TOP_COIN_COUNTS_SERVICES_SQL, TOP_COIN_COUNTS_SQL, readTopCoins,
} from "@blast/server/modules/social/happening/top-coins.ts";
import { urlAs } from "../../../../../core/test/fixtures/modules/database/role-fixtures.ts";
import { freshTestDatabase } from "../../../../../core/test/fixtures/modules/database/template.ts";
import { CLOCK, MARKET_CHECKPOINT, NOW, PER_COIN_SQL, SMALL_SCALE, coin, planNodes, readPerCoin, readSetBased, seedTopCoins, type PlanNode } from "../../../../test/fixtures/modules/social/top-coins.ts";

const databaseUrl = process.env.MISSION_CONTROL_TEST_DATABASE_URL;

test("both forms of the Top coins counts preserve per-coin counts, boundaries and price eligibility as the replica role", {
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
    assert.deepEqual(await readSetBased(replica, TOP_COIN_COUNTS_BY_COIN_SQL), actual, "one coin at a time counts the same");
    assert.deepEqual(await readSetBased(replica, TOP_COIN_COUNTS_BY_COIN_SERVICES_SQL), actual);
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
    assert.equal((await readTopCoins(autocommitReader(replica, "social"), { clockMs: CLOCK, nowMs: NOW, marketCheckpoint: MARKET_CHECKPOINT, walletServices: false }, createTopCoinCounts({ budgetMs: 60_000 })))?.trending.length, 50);

    const plans: Record<string, { Plan: PlanNode }> = { per_coin: await explain(PER_COIN_SQL), set_based: await explain(TOP_COIN_COUNTS_SQL), by_coin: await explain(TOP_COIN_COUNTS_BY_COIN_SQL) };
    await admin.query("UPDATE blast_infra_fixture.prices SET usd_price = 0 WHERE coin_type <> $1", [coin(0)]);
    await admin.query("ANALYZE blast_infra_fixture.prices");
    const one = await readPerCoin(replica);
    for (const sql of [TOP_COIN_COUNTS_SQL, TOP_COIN_COUNTS_BY_COIN_SQL]) assert.deepEqual(await readSetBased(replica, sql), one);
    plans.per_coin_one = await explain(PER_COIN_SQL);
    plans.set_based_one = await explain(TOP_COIN_COUNTS_SQL);
    plans.by_coin_one = await explain(TOP_COIN_COUNTS_BY_COIN_SQL);
    if (process.env.TOP_COINS_PLAN_OUTPUT) await writeFile(process.env.TOP_COINS_PLAN_OUTPUT, JSON.stringify({ fixture: SMALL_SCALE, plans }, null, 2) + "\n");

    // Every balance and every trade in the window, once each, and no step that multiplies them.
    const { rows: [read_once] } = await admin.query(`SELECT (SELECT count(*) FROM blast_infra_fixture.coin_balances)::int
      + (SELECT count(*) FROM blast_infra_fixture.activity WHERE timestamp_ms > $1::bigint - 86400000 AND timestamp_ms <= $1::bigint)::int AS rows`, [CLOCK]);
    // How often each plan may read the named wallets: once, or once per coin counted.
    for (const [name, namedReads] of [["set_based", 1], ["set_based_one", 1], ["by_coin", 64], ["by_coin_one", 1]] as const) {
      const nodes = planNodes(plans[name]!.Plan);
      const namedScans = nodes.filter((node) => node["CTE Name"] === "named");
      assert.ok(namedScans.length > 0 && namedScans.every((node) => node["Actual Loops"] <= namedReads), `${name}: the named wallets are joined as one set, never read again per holder or trade`);
      const activity = nodes.filter((node) => node["Relation Name"] === "activity" || node["Index Name"]?.startsWith("top_coins_activity"));
      assert.ok(activity.length > 0 && activity.every((node) => node["Node Type"] !== "Seq Scan"), `${name}: trades are read through an activity index`);
      if (name.startsWith("by_coin")) {
        assert.ok(activity.some((node) => node["Index Name"] === "top_coins_activity_coin"), `${name}: each coin's trades are read by coin`);
        assert.ok(nodes.every((node) => node["Relation Name"] !== "coin_balances" || node["Node Type"] !== "Seq Scan"), `${name}: each coin's balances are read by key`);
      }
      const largest = Math.max(...nodes.map((node) => node["Actual Rows"] * node["Actual Loops"] + (node["Rows Removed by Join Filter"] ?? 0) * node["Actual Loops"]));
      assert.ok(largest <= read_once.rows, `${name}: no step handles more rows than the balances and the window's trades together, got ${largest}`);
    }
  } finally {
    await Promise.all([admin.end(), replica.end()]);
    await database.drop();
  }
});
