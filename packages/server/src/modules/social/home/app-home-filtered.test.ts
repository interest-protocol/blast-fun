import assert from "node:assert/strict";
import test from "node:test";

import { installCoinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { AppHomeLaneFilter } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { appHomeColumns, paidLaneCoins, readFilteredHomeBoards } from "@blast/server/modules/social/home/app-home-filtered.ts";
import type { Candidate } from "@blast/server/modules/social/home/coins.ts";

const CLOCK = 100_000_000_000;
const MINUTE = 60_000;
type Row = Readonly<{ cap?: number | null; volume?: number; progress?: number | null; launched?: number | null; verified?: boolean; facts?: Record<string, unknown> }>;
const row = (coinType: string, { cap = null, volume = 0, progress = null, launched = null, verified = false, facts = {} }: Row) => ({
  coinType, score: 0, latestMs: null, launchedMs: launched, progressBps: progress, marketCapUsd: cap, fdvUsd: cap,
  inputs: { breadth: 1, activity: 1, recency: 1, volume },
  facts: { presale_id: null, tracked_pool_only: false, verified_team: verified, venue: "cetus", pool_id: "0x1", coin_type: coinType, quote_price_usd: null, graduation_target: null, ...facts },
}) as unknown as Candidate;
const curve = (coinType: string, progress: number, over: Row = {}) =>
  row(coinType, { progress, ...over, facts: { lifecycle: "migrated", curve_lifecycle: progress === 10_000 ? "migration_ready" : "live", ...over.facts } });
const graduate = (coinType: string, over: Row = {}) => row(coinType, { ...over, facts: { lifecycle: "migrated", curve_lifecycle: "migrated", ...over.facts } });
const sale = (id: string, percent: number, over: Record<string, unknown> = {}, verified = false) => row(`0x${id}::c::C`, { volume: 500, verified, facts: {
  presale_id: `0x${id}`, lifecycle: "open", curve_lifecycle: null, start_ms: String(CLOCK - 10 * MINUTE), end_ms: String(CLOCK + MINUTE), raised: String(percent), raise_target: "100", ...over,
} });
const base = (candidates: readonly Candidate[]) => ({ candidates, bounds: { clockMs: CLOCK } as never });

/** One coin that sits on a bound, one just short of it and one with the fact unknown, for every kind of coin a lane shows. */
const listed = listedType("OLDIE");
/** A meme coin of another platform: its community vouches for it, and its category is the ecosystem's. */
const outside = listedType("BELL");
const bases = {
  curves: base([
    curve("on", 4_400, { cap: 5_000, volume: 100, launched: CLOCK - 60 * MINUTE, verified: true }),
    curve("short", 4_300, { cap: 4_999.99, volume: 99, launched: CLOCK - 60 * MINUTE - 1 }),
    curve("unknown", 0),
    curve("bond-on", 7_500, { cap: 5_000, volume: 100, launched: CLOCK - 60 * MINUTE, verified: true }),
    curve("bond-short", 7_499, { cap: 4_999.99, volume: 99 }),
    curve("bond-unknown", 5_000),
    curve("ready", 10_000, { cap: 9_000, volume: 100 }),
  ]),
  all: base([
    graduate("grad-on", { cap: 5_000, volume: 100, launched: CLOCK - 60 * MINUTE, verified: true }),
    graduate("grad-short", { cap: 4_999.99, volume: 99 }),
    graduate("grad-unknown"),
    graduate("0xe::migrated::SALE", { cap: 6_000, volume: 100, facts: { presale_id: "0xe", curve_lifecycle: null } }),
    graduate(listed, { cap: 7_000, volume: 100, facts: { tracked_pool_only: true, curve_lifecycle: null } }),
    graduate(outside, { cap: 8_000, volume: 100, facts: { tracked_pool_only: true, curve_lifecycle: null } }),
    graduate(listedType("BROOK"), { cap: 7_000, volume: 100, facts: { tracked_pool_only: true, curve_lifecycle: null } }),
    graduate("0x2::outside::LISTED", { cap: 7_000, volume: 100, facts: { tracked_pool_only: true, curve_lifecycle: null } }),
  ]),
  sales: base([sale("a1", 44, {}, true), sale("a2", 75), sale("a3", 100, { lifecycle: "funded" })]),
};
const observations = {
  holders: new Map([
    ["on", 25], ["short", 24], ["bond-on", 25], ["bond-short", 24], ["ready", 300],
    ["grad-on", 25], ["grad-short", 24], ["0xe::migrated::SALE", 90], [listed, 5_000], [outside, 25],
  ]),
  lastTrades: new Map([["grad-on", CLOCK - MINUTE], ["grad-short", CLOCK - MINUTE - 1], [listed, CLOCK], [outside, CLOCK - MINUTE], ["0xe::migrated::SALE", CLOCK]]),
  liquidity: new Map([["on", 1_000], ["short", 999.99], ["bond-on", 1_000], ["grad-on", 1_000], ["grad-short", 999.99], [listed, 90_000]]),
};
const A1 = "0xa1::c::C";
const A2 = "0xa2::c::C";
const A3 = "0xa3::c::C";
const SOLD = "0xe::migrated::SALE";

const CASES: readonly (readonly [AppHomeColumn, AppHomeLaneFilter, readonly string[]])[] = [
  // No filter on the lane: every kind that belongs there, a listed meme coin included, and another listed coin on none.
  ["new", {}, ["on", "short", "unknown", A1]],
  ["graduating", {}, ["ready", "bond-on", "bond-short", "bond-unknown", A2, A3]],
  ["graduated", {}, ["grad-on", "grad-short", "grad-unknown", SOLD, listed, outside]],
  ["new", { min_cap: 5_000 }, ["on"]],
  ["new", { max_cap: 4_999.99 }, ["short"]],
  ["new", { min_cap: 6_000, max_cap: 5_000 }, []],
  ["new", { min_holders: 25 }, ["on"]],
  ["new", { min_holders: 1 }, ["on", "short"]],
  ["new", { min_volume: 100 }, ["on"]],
  ["new", { max_volume: 99 }, ["short", "unknown", A1]],
  ["new", { verified: 1 }, ["on", A1]],
  ["new", { age_minutes: 60 }, ["on", A1]],
  ["new", { age_minutes: 10 }, [A1]],
  ["new", { age_minutes: 60, min_holders: 25, min_cap: 1, verified: 1 }, ["on"]],
  ["new", { min_liquidity: 1_000 }, ["on"]],
  ["new", { max_liquidity: 999.99 }, ["short"]],
  ["graduating", { min_liquidity: 1 }, ["bond-on"]],
  ["graduated", { min_liquidity: 1_000 }, ["grad-on", listed]],
  ["graduated", { min_liquidity: 1, max_liquidity: 1_000 }, ["grad-on", "grad-short"]],
  ["graduating", { age_minutes: 60 }, ["bond-on", A2, A3]],
  ["graduated", { age_minutes: 60 }, ["grad-on"]],
  ["graduated", { age_minutes: 59 }, []],
  ["graduating", { min_cap: 5_000 }, ["ready", "bond-on"]],
  ["graduating", { max_cap: 4_999.99 }, ["bond-short"]],
  ["graduating", { min_holders: 25 }, ["ready", "bond-on"]],
  ["graduating", { min_volume: 1 }, ["ready", "bond-on", "bond-short"]],
  ["graduating", { verified: 1 }, ["bond-on"]],
  ["graduating", { progress_bps: 7_500 }, ["ready", "bond-on", A2, A3]],
  ["graduating", { progress_bps: 10_000 }, ["ready", A3]],
  ["graduated", { min_cap: 5_000 }, ["grad-on", SOLD, listed, outside]],
  ["graduated", { min_cap: 5_000, max_cap: 6_000 }, ["grad-on", SOLD]],
  ["graduated", { min_holders: 25 }, ["grad-on", SOLD, listed, outside]],
  ["graduated", { min_volume: 100 }, ["grad-on", SOLD, listed, outside]],
  ["graduated", { trade_seconds: 60 }, ["grad-on", SOLD, listed, outside]],
  ["graduated", { trade_seconds: 0 }, [SOLD, listed]],
];

test("each filter keeps the matching coins of every kind, bounds included, and never one whose fact is unknown", () => {
  for (const [column, filter, expected] of CASES) {
    const rows = appHomeColumns(bases, "24h", { [column]: filter }, observations)[column].map((candidate) => candidate.coinType);
    assert.deepEqual(rows.toSorted(), expected.toSorted(), `${column} ${JSON.stringify(filter)}`);
  }
  const verified = appHomeColumns(bases, "24h", { graduated: { verified: 1 } }).graduated.map((candidate) => candidate.coinType);
  assert.ok(verified.includes("grad-on") && !verified.includes("grad-short"));
});

test("the verified filter keeps a coin our list verified and drops a coin launched with its ticker", (t) => {
  t.after(() => installCoinCatalog(LISTED_COIN_ROWS));
  installCoinCatalog(LISTED_COIN_ROWS.map((row) => (row.symbol === "LEAF" ? { ...row, verified_team: true } : row)));
  const copy = `0x${"5a".repeat(32)}::leaf::LEAF`;
  const all = base([graduate(copy, { volume: 90 }), graduate(listedType("LEAF"), { volume: 10 }), graduate("joey", { volume: 5, verified: true })]);
  const { graduated } = appHomeColumns({ ...bases, all }, "24h", { graduated: { verified: 1 } });
  assert.deepEqual(graduated.map(({ coinType }) => coinType).toSorted(), [listedType("LEAF"), "joey"].toSorted());
});

test("a lane is filtered before it is cut to 20, runs fullest first, and a filter on one lane leaves the others whole", () => {
  const small = Array.from({ length: 30 }, (_, index) => curve(`small-${index}`, 4_000 - index, { launched: index }));
  const columns = appHomeColumns({ ...bases, curves: base([...small, curve("held", 10)]) }, "24h", { new: { min_holders: 25 } }, { holders: new Map([["held", 431]]) });
  assert.deepEqual(columns.new.map(({ coinType }) => coinType), ["held"]);
  assert.equal(columns.graduated.length, 6);
  const tied = appHomeColumns({ ...bases, curves: base([curve("older", 100, { launched: 1 }), curve("newer", 100, { launched: 2 }), curve("fuller", 200)]), sales: undefined }, "24h", { graduated: { verified: 1 } });
  assert.deepEqual(tied.new.map(({ coinType }) => coinType), ["fuller", "newer", "older"]);
});

test("a board leaves out a sale that failed, a coin that already graduated and a dust curve in Bonding", () => {
  const over = { end_ms: String(CLOCK - 1) };
  const columns = appHomeColumns({
    curves: base([curve("moved", 9_000), curve("dust", 8_000, { cap: 10 }), curve("fresh-dust", 100, { cap: 10 })]),
    // Twenty busier graduates rank above "moved": it left Bonding all the same.
    all: base([graduate("moved"), ...Array.from({ length: 20 }, (_, i) => graduate(`busy${i}`, { volume: 1_000 })), graduate("0xb5::c::C", { facts: { presale_id: "0xb5", curve_lifecycle: null } })]),
    sales: base([sale("b1", 80, over), sale("b2", 100, over), sale("b3", 80, { start_ms: String(CLOCK + 1) }), sale("b4", 80, { lifecycle: "cancelled" }), sale("b5", 100, { lifecycle: "funded" }), sale("b6", 0, { raise_target: "0" }), sale("b7", 130)]),
  }, "24h");
  assert.ok(!columns.graduated.some(({ coinType }) => coinType === "moved"));
  assert.deepEqual(columns.graduating.map(({ coinType, progressBps }) => [coinType, progressBps]), [["0xb2::c::C", 10_000], ["0xb7::c::C", 10_000]]);
  assert.deepEqual(columns.new.map(({ coinType }) => coinType), ["fresh-dust"]);
});

test("New starts with its three fullest open presales; Bonding and a sale past its end keep the order by fill", () => {
  const sales = [sale("e1", 1), sale("e2", 30), sale("e3", 2), sale("e4", 3), sale("e5", 40, { end_ms: String(CLOCK - 1) }), sale("e6", 60)];
  const columns = appHomeColumns({ curves: base([curve("full", 4_900), curve("fresh", 50), curve("closing", 9_000)]), all: base([]), sales: base(sales) }, "24h");
  assert.deepEqual(columns.new.map(({ coinType }) => coinType), ["0xe2::c::C", "0xe4::c::C", "0xe3::c::C", "full", "0xe1::c::C", "fresh"]);
  assert.deepEqual(columns.graduating.map(({ coinType }) => coinType), ["closing", "0xe6::c::C"]);
});

test("a lane past 20 rows keeps five seats for its presales, even ones nobody backed yet", () => {
  const curves = base(Array.from({ length: 25 }, (_, index) => curve(`c${index}`, 100 + index)));
  const sales = base(Array.from({ length: 6 }, (_, index) => sale(`d${index}`, 0)));
  const rows = appHomeColumns({ curves, all: base([]), sales }, "24h").new.map(({ coinType }) => coinType);
  assert.equal(rows.length, 20);
  assert.deepEqual(rows.slice(0, 5), ["0xd0::c::C", "0xd1::c::C", "0xd2::c::C", "c24", "c23"]);
  assert.deepEqual(rows.slice(-2), ["0xd3::c::C", "0xd4::c::C"]);
});

test("New keeps its five newest launches however empty, in their own place, and a paid coin changes none of it", () => {
  const curves = base(Array.from({ length: 30 }, (_, index) => curve(`c${index}`, 100 + index * 100, { launched: CLOCK - (index + 1) * MINUTE })));
  const rows = appHomeColumns({ curves, all: base([]) }, "24h").new.map(({ coinType }) => coinType);
  assert.equal(rows.length, 20);
  assert.deepEqual(rows, [...Array.from({ length: 15 }, (_, index) => `c${29 - index}`), "c4", "c3", "c2", "c1", "c0"]);
  const paid = { ...base([curve("c9", 1_000, { cap: 50_000 })]), promotions: [{ coinKey: "c9", startedAtMs: 1, endsAtMs: CLOCK + MINUTE }] };
  assert.deepEqual(appHomeColumns({ curves, all: base([]), sales: paid as never }, "24h").new.map(({ coinType }) => coinType), rows);
});

test("a catalog pool or an open sale of the same coin leaves its filling curve in Bonding: only a graduated coin moved", () => {
  const all = base([
    graduate("pool", { facts: { tracked_pool_only: true, curve_lifecycle: null } }),
    graduate("sold", { facts: { presale_id: "0xc0", lifecycle: "open", curve_lifecycle: null } }),
  ]);
  const columns = appHomeColumns({ curves: base([curve("pool", 5_000), curve("sold", 6_000)]), all }, "24h");
  assert.deepEqual(columns.graduating.map(({ coinType }) => coinType), ["sold", "pool"]);
});

const paidUntil = (coinKey: string, endsAtMs = CLOCK + MINUTE) => ({ coinKey, startedAtMs: 0, endsAtMs });

test("each paid coin is in its own column, earliest payer first, a quiet curve and a raising sale included", () => {
  const quiet = curve("quiet", 6_000, { cap: 5_000 });
  const paid = paidLaneCoins({
    curves: base([curve("busy", 4_000, { cap: 5_000 })]),
    all: base([graduate("grad", { cap: 5_000 })]),
    sales: { ...base([quiet, sale("a1", 44)]), promotions: [paidUntil("quiet", 7), paidUntil("grad"), paidUntil("busy"), paidUntil("0xa1")] },
  });
  assert.deepEqual(paid.map(({ column, candidate, endsAtMs }) => [column, candidate.coinType, endsAtMs]), [
    ["graduating", "quiet", 7], ["graduated", "grad", CLOCK + MINUTE], ["new", "busy", CLOCK + MINUTE], ["new", A1, CLOCK + MINUTE],
  ]);
});

test("a paid coin moves to Graduated with the first list that knows it graduated", () => {
  const migrated = graduate(A1, { cap: 5_000, facts: { presale_id: "0xa1" } });
  const paid = paidLaneCoins({
    curves: base([curve("busy", 9_000, { cap: 5_000 })]), all: base([]),
    sales: { ...base([migrated, graduate("busy", { cap: 5_000 })]), promotions: [paidUntil("0xa1"), paidUntil("busy")] },
  });
  assert.deepEqual(paid.map(({ column, candidate }) => [column, candidate.coinType]), [["graduated", A1], ["graduated", "busy"]]);
});

test("a paid coin under the dust line, one of no column and a fifth one take no place", () => {
  const coins = ["one", "two", "three", "four", "five"];
  const paid = paidLaneCoins({
    curves: base([curve("dust", 100, { cap: 10 }), ...coins.map((name) => curve(name, 100, { cap: 5_000 }))]),
    all: base([row("listed", { cap: 5_000, facts: { tracked_pool_only: true, lifecycle: "migrated", curve_lifecycle: null } })]),
    sales: { ...base([]), promotions: ["dust", "listed", "gone", ...coins].map((key) => paidUntil(key)) },
  });
  assert.deepEqual(paid.map(({ candidate }) => candidate.coinType), ["one", "two", "three", "four"]);
});

test("a failed pool read fails Graduated's liquidity filter alone, and a coin that graduated is not valued by its old curve", async () => {
  const bounds = { clockMs: CLOCK, marketClockMs: CLOCK, marketCheckpoint: 1 } as never;
  // A thousand dollars paid in.
  const paid = { quote_reserve: "1000000000", quote_decimals: 6, quote_price_usd: "1", quote_price_as_of_ms: String(CLOCK), price_as_of_ms: null };
  const pool = { venue: "cetus", pool_id: `0x${"1".repeat(64)}`, price_as_of_ms: null };
  const read = (over: Readonly<{ rows?: () => Promise<{ rows: never[] }>; tracked?: () => Promise<never>; facts?: Record<string, unknown> }>, board: NonNullable<Parameters<typeof appHomeColumns>[2]>) => readFilteredHomeBoards(
    { read: over.rows ?? (() => Promise.resolve({ rows: [] })) } as unknown as ReadableDatabase, "24h", { trackedPoolMarket: over.tracked } as never,
    { ...bases, curves: { ...base([curve("filling", 100, { facts: paid }), curve("moved", 200, { facts: paid })]), bounds }, all: { ...base([graduate("moved", { facts: { ...pool, ...over.facts } })]), bounds } } as never,
    [{ new: { min_liquidity: 1_000 } }, board],
  );
  const down = () => Promise.reject(new Error("pools down"));
  const [curves, pools] = read({ rows: down }, { graduated: { min_liquidity: 1 } });
  await assert.rejects(pools!, /pools down/);
  assert.deepEqual((await curves!).columns.new.map(({ coinType }) => coinType), ["filling"]);
  const [, tracked] = read({ tracked: down, facts: { tracked_pool_only: true, coin_type: listed } }, { graduated: { min_liquidity: 1 } });
  await assert.rejects(tracked!, /pools down/, "never as if no pool matched");
});
