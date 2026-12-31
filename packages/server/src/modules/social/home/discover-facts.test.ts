import assert from "node:assert/strict";
import test from "node:test";

import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { createPublicPresaleReader } from "../presales/public-reads.ts";
import type { SharedPublicRead } from "../read-cache.ts";
import { LANE_CURVES_BASE, readHomeDiscoverBase, type HomeReadContext } from "./coins.ts";
import { readDexVolumes } from "./dex-volume.ts";
import { readDiscoverFacts, type DiscoverSnapshot } from "./discover-facts.ts";
import { readDiscoverRankSource } from "./discover-shadow.ts";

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
  const expected = { snapshot, facts: new Map() };
  let reads = 0;
  const load = async () => {
    reads++;
    return expected;
  };
  const key = "scope";
  const incompatible = createPublicPresaleReader(now);
  await incompatible(`home.discover-facts:v1:${key}`, async () => ({ version: 0, readAtMs: 19_000 }), 10_000);
  const expired = createPublicPresaleReader(now);
  await expired(`home.discover-facts:v1:${key}`, async () => ({ version: 1, readAtMs: 10_000 }), 10_000);

  for (const shared of [unavailable, incompatible, expired]) {
    assert.equal(await readDiscoverFacts({ shared, now, readAt: () => {} }, key, load), expected);
  }
  assert.equal(reads, 3);
});

/** Every process's shared tier, a stored answer copied as Redis would, with the promised time to live. */
function fleet(now: () => number) {
  const stored = new Map<string, { until: number; json: string }>();
  const put = async (key: string, value: unknown, ttlMs: number, readAtMs: number) => {
    if ((stored.get(key)?.until ?? 0) < readAtMs + ttlMs) stored.set(key, { until: readAtMs + ttlMs, json: JSON.stringify(value) });
  };
  const shared = Object.assign(async <T>(key: string, load: () => Promise<T>, ttlMs: number, valueReadAt?: (value: T) => number) => {
    const held = stored.get(key);
    if (held && held.until > now()) return JSON.parse(held.json) as T;
    const startedMs = now();
    const value = await load();
    await put(key, value, ttlMs, Math.min(startedMs, valueReadAt?.(value) ?? Infinity));
    return value;
  }, { put }) as SharedPublicRead;
  return { shared, keys: () => [...stored.keys()].map((key) => key.split(":v")[0]) };
}

/** One coin listed and one paid for, both on Cetus. `reads` names each statement run. */
function listedAndPaid(now: () => number) {
  const reads: string[] = [];
  const held = new Map<string, Promise<void>>();
  let failing: string | undefined;
  let covered = true;
  const coin = (name: string) => ({
    presale_id: null, coin_type: `0x2::${name}::${name.toUpperCase()}`, symbol: name, name, icon_url: null, verified_team: false, tracked_pool_only: false,
    sale_decimals: 6, lifecycle: "migrated", venue: "cetus", pool_id: "0x9", quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9,
    start_ms: "0", end_ms: "0", raise_target: "0", raised: "0", participants: "0", opened_ms: null, launched_ms: "1", launch_id: "0x1", supply: "1000000000000000",
    total_supply: "1000000000000000", price_usd: "0.001", price_as_of_ms: "19000", price_checkpoint: null, price_24h_usd: null, open_24h_as_of_ms: null,
    change_24h_from_ms: null, holders: null, holders_as_of_ms: null, holders_at_start: null, quote_price_usd: null, escrowed: null,
    curve_lifecycle: "migrated", quote_reserve: null, graduation_target: null, graduated_ms: "1",
  });
  const answer = (sql: string, values: readonly unknown[]): readonly [string, readonly unknown[]] => {
    if (sql.includes("AS verified_team")) {
      const paid = JSON.stringify(values).includes("0x2::paid::PAID");
      return paid ? ["paid facts", [coin("paid")]] : ["facts", [coin("listed")]];
    }
    if (sql.includes("chain_read_v1.dex_swap_volume s")) {
      const coins = values[0] as string[];
      return [`volume of ${coins.join()}`, coins.map((coin_type) => ({ coin_type, usd: String(now()), cetus_usd: "5", bluefin_usd: null, swaps: covered ? "2" : null, complete: covered, cetus_complete: true, bluefin_complete: true }))];
    }
    if (sql.includes("home_result")) {
      const coins = (JSON.parse(String(values.find((value) => typeof value === "string" && value.startsWith("[{")))) as { sale_token: string }[]).map((row) => row.sale_token);
      return [`activity of ${coins.join()}`, coins.map((sale) => ({
        sale, who: "0x3", kind: "trade_buy", quote_type: "0x2::sui::SUI", sale_quote: "0x2::sui::SUI", sale_quote_symbol: "SUI",
        sale_quote_decimals: 9, n: "1", atoms: "2", usd: "2", unpriced: "0", tokens: "1", latest_ms: "18000",
      }))];
    }
    if (/promoted_coin/.test(sql)) return ["paid spots", [{ coin_key: "0x2::paid::PAID", started_at: new Date(1_000), ends_at: new Date(90_000) }]];
    return ["bounds", [{ presale_checkpoint: "31", presale_timestamp_ms: String(now()), market_checkpoint: String(now()), market_timestamp_ms: String(now()), observed_ms: String(now()), has_dex_volume: true }]];
  };
  const db = { read: async (sql: string, values: readonly unknown[] = []) => {
    const [name, rows] = answer(sql, values);
    reads.push(name);
    await held.get(name);
    if (failing && name.startsWith(failing)) throw new Error("Synthetic timeout");
    return { rows };
  } } as unknown as ReadableDatabase;
  return { db, held, cover: (on: boolean) => { covered = on; }, fail: (name?: string) => { failing = name; }, reads: () => reads.splice(0).sort() };
}

const LISTED = "0x2::listed::LISTED";
const PAID = "0x2::paid::PAID";

const homeContext = (nowMs: number, more: object = {}) => ({
  nowMs, hiddenKinds: [], includePresales: true, includeMobileMarket: true, includeLiveInputs: true, includeRollingChange: true,
  includeDexVolume: true, includeCurve: true, includeRecentBuys: true, includeRecentBuyUsd: true, ...more,
}) as unknown as HomeReadContext;

/** One process's request for the list with its paid spots, and the age it reports. */
async function requested(db: ReadableDatabase, shared: SharedPublicRead, now: () => number, more: object = { includePromoted: true }) {
  let readAtMs = Infinity;
  const base = await readHomeDiscoverBase(db, "24h", "all", homeContext(now(), more), { shared, now, readAt: (ms) => { readAtMs = Math.min(readAtMs, ms); } });
  return {
    age: now() - readAtMs,
    coins: base.candidates.map(({ coinType, counts }) => [coinType, counts?.participants]),
    volumes: [...base.dexVolumes!].map(([coin, { volume, swaps }]) => [coin, volume.usd, swaps.count]),
  };
}

const ranked = (db: ReadableDatabase, shared: SharedPublicRead, now: () => number, snapshotMs = now()) =>
  readDiscoverRankSource(db, { nowMs: now(), hiddenKinds: [], terms: null } as unknown as Parameters<typeof readDiscoverRankSource>[1], 1, { shared, now, snapshotMs });

test("Requests after the scheduled ranking take its facts and volumes, and never pass its age off as less", async () => {
  let clock = 20_000;
  const now = () => clock;
  const { shared } = fleet(now);
  const { db, reads } = listedAndPaid(now);
  const rankReads = [`activity of ${LISTED}`, "bounds", "bounds", "facts", `volume of ${LISTED}`];

  await ranked(db, shared, now);
  assert.deepEqual(reads(), rankReads);
  clock += 5_000;
  assert.equal((await ranked(db, shared, now)).snapshot.rows[0]!.volume_usd, "25000");
  assert.deepEqual(reads(), rankReads, "a stored read never stands in for the ranking's own");

  clock += 3_000;
  const first = await requested(db, shared, now);
  assert.deepEqual(first, {
    age: 3_000,
    coins: [[LISTED, "1"], [PAID, "1"]],
    volumes: [[LISTED, "25000", 2], [PAID, "28000", 2]],
  }, "a paid coin has its own activity, and the listed coins' volume belongs to their facts");
  assert.deepEqual(reads(), [`activity of ${LISTED},${PAID}`, "paid facts", "paid spots", `volume of ${PAID}`]);

  clock += 1_000;
  assert.deepEqual(await requested(db, shared, now), { ...first, age: 4_000 });
  assert.deepEqual(reads(), [`activity of ${LISTED},${PAID}`], "a quiet paid coin costs the next process nothing more");

  await ranked(db, shared, now);
  clock += 5_000;
  assert.equal((await requested(db, shared, now)).age, 6_000, "a list is as old as its paid spots when those were read first");
});

test("A list is as old as its volume, also when newer facts ask for the same one", async () => {
  let clock = 20_000;
  const { shared } = fleet(() => clock);
  // The chain clock and checkpoint stand still, so every list below asks for the same volume.
  const { db, cover, reads } = listedAndPaid(() => 20_000);
  cover(false);
  await ranked(db, shared, () => clock);
  cover(true);
  clock += 9_000;
  reads();
  const other = await requested(db, shared, () => clock, { includeRollingChange: false });
  assert.deepEqual(reads(), [`activity of ${LISTED}`, "bounds", "bounds", "facts"]);
  assert.deepEqual([other.volumes, other.age], [[[LISTED, "20000", null]], 9_000]);
});

test("What the ranking leaves dates from its snapshot, so it never replaces an answer read after that", async () => {
  let clock = 20_000;
  const now = () => clock;
  const { shared } = fleet(now);
  const { db, held, cover } = listedAndPaid(() => 20_000);
  const gate = Promise.withResolvers<void>();
  held.set(`activity of ${LISTED}`, gate.promise);
  cover(false);
  const ranking = ranked(db, shared, now);
  await new Promise((resolve) => { setImmediate(resolve); });
  held.clear();
  cover(true);
  clock += 1_000;
  assert.deepEqual((await requested(db, shared, now, {})).volumes, [[LISTED, "20000", 2]]);
  // The ranking goes on in its own snapshot, where the coverage is still missing.
  cover(false);
  clock += 1_000;
  gate.resolve();
  await ranking;
  cover(true);
  assert.deepEqual((await requested(db, shared, now, {})).volumes, [[LISTED, "20000", 2]]);
});

test("A volume that fails or belongs to other coins never replaces a read, and the facts are still shared", async () => {
  const now = () => 20_000;
  const { shared, keys } = fleet(now);
  const { db, fail, reads } = listedAndPaid(now);
  const context = { nowMs: 20_000, hiddenKinds: [], includePresales: true, includeDexVolume: true } as unknown as HomeReadContext;
  fail("volume");
  await assert.rejects(readHomeDiscoverBase(db, "24h", "all", context, { shared, now, snapshotMs: 20_000 }), /Synthetic timeout/);
  assert.deepEqual(keys(), ["home.discover-facts"]);
  fail();
  reads();
  await readHomeDiscoverBase(db, "24h", "all", context, { shared, now });
  assert.deepEqual(reads(), [`activity of ${LISTED}`, `volume of ${LISTED}`]);

  const bounds = { clockMs: 20_000, dexClockMs: 20_000, presaleCheckpoint: 1, marketCheckpoint: 2 };
  const asked: string[] = [];
  const keysOf = (coins: readonly string[], more: object = {}) => readDexVolumes(db, coins.map((coin_type) => ({ coin_type, tracked_pool_only: false })), "24h", { ...bounds, ...more }, ["trade_buy", "trade_sell"],
    async (key, read) => { asked.push(key); return read(); });
  await keysOf([LISTED]);
  await keysOf([LISTED, PAID]);
  await keysOf([LISTED], { marketCheckpoint: 3 });
  await keysOf([LISTED], { dexClockMs: 80_000 });
  await keysOf([LISTED], { hasDexTradeSides: true });
  assert.equal(new Set(asked).size, 5, "other coins, a later checkpoint or window, or another statement is another key");
  await keysOf([LISTED]);
  assert.equal(asked[5], asked[0]);
});

test("A shared tier that cannot store never fails the ranking", async () => {
  const now = () => 20_000;
  const { db } = listedAndPaid(now);
  const shared = Object.assign(async <T>(_: string, load: () => Promise<T>) => load(), { put: () => Promise.reject(new Error("Valkey unavailable")) }) as SharedPublicRead;
  const base = await readHomeDiscoverBase(db, "24h", "all", { nowMs: 20_000, hiddenKinds: [], includePresales: true, includeDexVolume: true } as unknown as HomeReadContext, { shared, now, snapshotMs: 20_000 });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(base.candidates.map(({ coinType }) => coinType), [LISTED]);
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
