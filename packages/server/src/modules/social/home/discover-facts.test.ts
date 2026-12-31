import assert from "node:assert/strict";
import test from "node:test";

import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { createPublicPresaleReader } from "../presales/public-reads.ts";
import { LANE_CURVES_BASE, readHomeDiscoverBase, type HomeReadContext } from "./coins.ts";
import { readDiscoverFacts, type DiscoverSnapshot } from "./discover-facts.ts";

test("Discover loads the local snapshot when Redis is unavailable or the facts record is unusable", async () => {
  const now = () => 20_000;
  const unavailable = createPublicReadCache({
    execute: async () => { throw new Error("Valkey unavailable"); },
  }, "test-home-facts", "s".repeat(32));
  const snapshot: DiscoverSnapshot = {
    window: "24h",
    bounds: { clockMs: 19_000, presaleCheckpoint: 31, marketCheckpoint: 32 },
    asOf: { checkpoint: 31, timestamp_ms: 19_000, lag_ms: 1_000 },
    requestMs: 20_000,
  };
  const expected = { snapshot, facts: new Map(), sides: Promise.resolve([]) };
  let reads = 0;
  const load = async () => {
    reads++;
    return expected;
  };
  const sidesOf = async () => assert.fail("A rejected snapshot must use the complete local read");
  const key = "scope";
  const incompatible = createPublicPresaleReader(now);
  await incompatible(`home.discover-facts:v1:${key}`, async () => ({ version: 0, readAtMs: 19_000 }), 10_000);
  const expired = createPublicPresaleReader(now);
  await expired(`home.discover-facts:v1:${key}`, async () => ({ version: 1, readAtMs: 10_000 }), 10_000);

  for (const shared of [unavailable, incompatible, expired]) {
    assert.equal(await readDiscoverFacts({ shared, now, readAt: () => {} }, key, load, sidesOf), expected);
  }
  assert.equal(reads, 3);
});

test("The process that reads the facts finds the coins' activity from them, a dust coin's too, without its sources again", async () => {
  const reads: { sql: string; values: readonly unknown[] }[] = [];
  const curve = {
    presale_id: null, coin_type: "0x2::dust::DUST", symbol: "DUST", name: "Dust", icon_url: null, verified_team: false, tracked_pool_only: false,
    sale_decimals: 6, lifecycle: "migrated", venue: "blast_curve", pool_id: null, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9,
    start_ms: "0", end_ms: "0", raise_target: "0", raised: "0", participants: "0", opened_ms: null, launched_ms: "1", launch_id: "0x1", supply: "1",
    total_supply: "1000000", price_usd: "0.001", price_as_of_ms: "19000", price_checkpoint: null, price_24h_usd: null, open_24h_as_of_ms: null,
    change_24h_from_ms: null, holders: null, holders_as_of_ms: null, holders_at_start: null, quote_price_usd: null, escrowed: null,
    curve_lifecycle: "live", quote_reserve: "0", graduation_target: "1", graduated_ms: null,
  };
  const side = {
    sale: curve.coin_type, who: "0x3", kind: "trade_buy", quote_type: curve.quote_type, sale_quote: curve.quote_type, sale_quote_symbol: "SUI",
    sale_quote_decimals: 9, n: "1", atoms: "2", usd: "2", unpriced: "0", tokens: "1", latest_ms: "18000",
  };
  const db = {
    read: async (sql: string, values: readonly unknown[] = []) => {
      reads.push({ sql, values });
      if (sql.includes("AS verified_team")) return { rows: [curve] };
      if (sql.includes("home_result")) return { rows: [side] };
      return { rows: [{ presale_checkpoint: "31", presale_timestamp_ms: "19000", market_checkpoint: "32", market_timestamp_ms: "19000", observed_ms: "20000" }] };
    },
  } as unknown as ReadableDatabase;

  for (const stage of ["all", "new", "almost", LANE_CURVES_BASE] as const) {
    reads.length = 0;
    const base = await readHomeDiscoverBase(db, "24h", stage, { nowMs: 20_000, hiddenKinds: [], includePresales: true } as unknown as HomeReadContext);
    assert.equal(base.candidates.length, stage === "all" || stage === "almost" ? 0 : 1, `${stage}: only its own lists show a dust curve`);
    assert.deepEqual(base.sides, [side], `${stage}: the activity read reaches the list`);
    const activity = reads.filter(({ sql }) => sql.includes("home_result"));
    assert.equal(activity.length, 1, stage);
    assert.match(activity[0].sql, /jsonb_to_recordset/);
    assert.doesNotMatch(activity[0].sql, /hydrated_coin_metadata|chain_read_v1\.pools/, "the coins are not looked up a second time");
    const selected = activity[0].values.find((value) => typeof value === "string" && value.startsWith("[{"));
    assert.deepEqual(JSON.parse(String(selected)).map((coin: { sale_token: string }) => coin.sale_token), [curve.coin_type]);
    assert.equal(/hs\.coin_type FROM home_sales/.test(activity[0].sql), stage !== "all", `${stage}: a bounded list reads its own coins' activity only`);
    const order = reads.map(({ sql }) => sql.includes("AS verified_team") ? "facts" : sql.includes("home_result") ? "activity" : "bounds");
    assert.ok(order.indexOf("facts") < order.indexOf("activity"));
  }
});
