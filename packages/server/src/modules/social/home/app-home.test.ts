import assert from "node:assert/strict";
import test from "node:test";

import { HOME_TRENDING_WINDOWS } from "@blast/core/modules/social/contracts/home.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { appHomeFilterParams } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { appHomeColumns, curveTradesOf, linksOf, parseAppHomeRequest } from "@blast/server/modules/social/home/app-home.ts";
import { parseActivityStreamQuery } from "@blast/server/modules/social/home/activity-stream.ts";
import { livePoolKey, parseHomeCoinsWindow, tradedPoolKeys, type Candidate } from "@blast/server/modules/social/home/coins.ts";
import { parseFollowingRequest } from "@blast/server/modules/social/home/following.ts";
import { parseHomeQuery } from "@blast/server/modules/social/home/rank.ts";
import { parseThreadQuery } from "@blast/server/modules/social/home/thread.ts";
import { parseTradersQuery } from "@blast/server/modules/social/home/traders.ts";
import { listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";

const bounds = { clockMs: 10_000_000 };
const active = { breadth: 1, activity: 1, recency: 1, volume: 1 };
const facts = { presale_id: null, tracked_pool_only: false, verified_team: false, venue: "cetus", pool_id: "0xpool" };
const curve = (coinType: string, progressBps: number | null, launchedMs: number, over: Partial<Candidate> = {}) => ({
  coinType, score: 0, inputs: active, latestMs: null, launchedMs, progressBps,
  facts: { ...facts, coin_type: coinType, lifecycle: "live", curve_lifecycle: progressBps === 10_000 ? "migration_ready" : "live" },
  ...over,
}) as unknown as Candidate;
const traded = (coinType: string, score: number, over: Record<string, unknown> = {}) => ({
  coinType, score, inputs: active, latestMs: 1, launchedMs: 1, progressBps: null,
  facts: { ...facts, coin_type: coinType, lifecycle: "migrated", curve_lifecycle: "migrated", ...over },
}) as unknown as Candidate;
const base = (candidates: readonly Candidate[]) => ({ candidates, bounds } as never);
const names = (rows: readonly Candidate[]) => rows.map((row) => row.coinType);

test("columns split live curves at 40 %, order each column, keep 20 rows and leave presales out", () => {
  // 25 live curves under the cut, launched 1..25: New keeps the 20 newest.
  const fresh = Array.from({ length: 25 }, (_, index) => curve(`new-${index + 1}`, 100 * index, index + 1));
  const columns = appHomeColumns({
    new: base([...fresh, curve("at-cut", 4_000, 99), curve("unknown-target", null, 98)]),
    graduating: base([
      curve("under-cut", 3_999, 1),
      curve("at-cut", 4_000, 99),
      curve("ready", 10_000, 2),
      curve("almost", 9_900, 3),
    ]),
    all: base([
      traded("low", 10),
      traded("high", 90),
      curve("live", 9_000, 5),
      traded("presale", 99, { presale_id: "0xsale", lifecycle: "open", curve_lifecycle: null }),
      traded("catalog", 95, { tracked_pool_only: true, curve_lifecycle: null }),
    ]),
  }, "1h");
  assert.deepEqual(names(columns.new), Array.from({ length: 20 }, (_, index) => `new-${25 - index}`));
  assert.deepEqual(names(columns.graduating), ["ready", "almost", "at-cut"]);
  assert.deepEqual(names(columns.graduated), ["high", "low"]);
});

const sale = (id: string, raised: number, target: number, over: Record<string, unknown> = {}) => ({
  coinType: `0x${id}::c::C`, score: 0, inputs: active, latestMs: null, launchedMs: null, progressBps: null,
  facts: { ...facts, coin_type: `0x${id}::c::C`, presale_id: `0x${id}`, lifecycle: "open", curve_lifecycle: null,
    start_ms: String(bounds.clockMs - 1_000), end_ms: String(bounds.clockMs + 3_600_000), raised: String(raised), raise_target: String(target), ...over },
}) as unknown as Candidate;

test("a presale raising now is a lane row: New under the cut, Graduating from it (a funded one too); upcoming and cancelled ones stay off", () => {
  const columns = appHomeColumns({
    new: base([curve("curve-new", 1_000, 5)]),
    graduating: base([curve("curve-bond", 6_000, 1)]),
    all: base([traded("coin", 50)]),
    sales: base([
      sale("a1", 1_000, 10_000),
      sale("b2", 7_000, 10_000),
      sale("c3", 25_000, 20_000, { lifecycle: "funded" }),
      sale("d4", 0, 10_000, { start_ms: String(bounds.clockMs + 60_000) }),
      sale("e5", 9_000, 10_000, { lifecycle: "cancelled" }),
      sale("f6", 1, 0),
    ]),
  }, "1h");
  assert.deepEqual(names(columns.new), ["0xa1::c::C", "curve-new"], "a sale's age is its opening");
  assert.deepEqual(names(columns.graduating), ["0xc3::c::C", "0xb2::c::C", "curve-bond"]);
  assert.deepEqual(columns.graduating.map((row) => row.progressBps), [10_000, 7_000, 6_000], "fill over target, capped at full");
});

test("a coin two bases read at different times sits only in its furthest column, and the nearer one still fills", () => {
  // New's base read "crossing" at 39.99 %; Graduating's later base reads it at 40 %. "moved" reads as a
  // curve in Graduating's base and as migrated in the whole list's.
  const fresh = Array.from({ length: 21 }, (_, index) => curve(`new-${index + 1}`, 100, index + 1));
  const columns = appHomeColumns({
    new: base([...fresh, curve("crossing", 3_999, 50)]),
    graduating: base([curve("crossing", 4_000, 50), curve("moved", 9_900, 3)]),
    all: base([traded("moved", 90)]),
  }, "1h");
  assert.deepEqual(names(columns.graduated), ["moved"]);
  assert.deepEqual(names(columns.graduating), ["crossing"]);
  assert.deepEqual(names(columns.new), Array.from({ length: 20 }, (_, index) => `new-${21 - index}`));
});

test("a coin past the cut but ranked below Graduating's 20 rows stays out of New", () => {
  const full = Array.from({ length: 20 }, (_, index) => curve(`full-${index}`, 9_000 - index, index + 100));
  const columns = appHomeColumns({
    new: base([curve("fresh", 100, 1), curve("lagging", 3_999, 2)]),
    graduating: base([...full, curve("lagging", 4_000, 2)]),
    all: base([]),
  }, "1h");
  assert.equal(columns.graduating.length, 20);
  assert.equal(names(columns.graduating).includes("lagging"), false);
  assert.deepEqual(names(columns.new), ["fresh"]);
});

test("a graduated coin whose cached curve row still reads live (cache skew) is in neither Graduating nor New", () => {
  // The curve read and the graduated read are cached apart, so for a moment a coin can be in both. 20 graduated
  // coins rank above "moved", so Graduated's page does not show it; "keyed" carries a presale key.
  const ranked = Array.from({ length: 20 }, (_, index) => traded(`top-${index}`, 100 + index));
  const columns = appHomeColumns({
    new: base([curve("fresh", 100, 1), curve("early", 50, 2)]),
    graduating: base([curve("moved", 9_000, 3), curve("keyed", 4_500, 2), curve("filling", 5_000, 4)]),
    all: base([...ranked, traded("moved", 1), traded("keyed", 1, { presale_id: "0xsale" }), traded("early", 1)]),
  }, "1h");
  assert.equal(names(columns.graduated).includes("moved"), false);
  assert.deepEqual(names(columns.graduating), ["filling"]);
  assert.deepEqual(names(columns.new), ["fresh"]);
});

test("a filling curve's row counts its buys and sells, tiny ones too, and says nothing it cannot count", () => {
  const side = (sale: string, kind: string, curve_n: string | undefined) => ({ sale, kind, n: "0", curve_n });
  const kinds = ["trade_buy", "trade_sell"];
  const sides = [side("a", "trade_buy", "20"), side("a", "trade_buy", "7"), side("a", "trade_sell", "9"), side("a", "burn", "4"), side("b", "trade_buy", "1")];
  const read = (coin: Candidate, rows: unknown[] = sides, shown = kinds) => curveTradesOf(coin.facts, { sides: rows, kinds: shown } as never);
  assert.deepEqual(read(curve("a", 7_000, 1)), { buys: 27, sells: 9 });
  assert.equal(read(curve("quiet", 100, 1)), undefined, "no rows prove no zero");
  assert.equal(read(traded("a", 1)), undefined, "a graduated coin's split is its DEX count's");
  assert.equal(read(curve("a", 100, 1), [...sides, side("a", "trade_sell", undefined)]), undefined, "a row an older server cached");
  assert.equal(read(curve("a", 100, 1), sides, ["trade_buy"]), undefined, "sells are hidden");
});

test("a row in the whole list that is not graduated leaves its filling curve in Graduating", () => {
  const columns = appHomeColumns({
    new: base([]),
    graduating: base([curve("pool", 5_000, 1), curve("sale", 6_000, 2)]),
    all: base([
      traded("pool", 1, { tracked_pool_only: true }),
      traded("sale", 1, { presale_id: "0xsale", lifecycle: "open", curve_lifecycle: null }),
    ]),
  }, "1h");
  assert.deepEqual(names(columns.graduating), ["sale", "pool"]);
});

test("app Home accepts every lane filter with the flags, and equal filters share one key", () => {
  const request = parseAppHomeRequest(new URLSearchParams("dex_swaps=1&dex_sides=1&live_metrics=1&window=24h&new_min_cap=001000.000&new_age_minutes=60&graduating_progress_bps=7500&graduated_trade_seconds=300&graduated_verified=1"));
  assert.deepEqual(request, { window: "24h", liveMetrics: true, filters: {
    new: { min_cap: 1_000, age_minutes: 60 }, graduating: { progress_bps: 7_500 }, graduated: { verified: 1, trade_seconds: 300 },
  } });
  const key = (query: string) => appHomeFilterParams(parseAppHomeRequest(new URLSearchParams(`window=24h&${query}`)).filters!).toString();
  assert.equal(key("graduated_min_holders=0250&new_min_cap=10.0"), key("new_min_cap=10&graduated_min_holders=250"));
  assert.equal(parseAppHomeRequest(new URLSearchParams("window=24h")).filters, undefined, "no filter keeps the ordinary board and its key");
});

test("window: 5m and 6h are accepted, 1h is the default, anything else is refused", () => {
  assert.equal(parseAppHomeRequest(new URLSearchParams("window=5m")).window, "5m");
  assert.equal(parseAppHomeRequest(new URLSearchParams("window=6h")).window, "6h");
  assert.equal(parseAppHomeRequest(new URLSearchParams("")).window, "1h");
  assert.equal(parseAppHomeRequest(new URLSearchParams("window=24h&dex_swaps=1")).window, "24h");
  assert.equal(parseAppHomeRequest(new URLSearchParams("window=24h&dex_swaps=1&dex_sides=1")).window, "24h");
  for (const query of [
    "window=7d", "window=1h&window=24h", "window=1h&sort=newest", "dex_swaps=0", "dex_swaps=1&dex_swaps=1",
    "dex_sides=1", "dex_swaps=1&dex_sides=0", "dex_swaps=1&dex_sides=1&dex_sides=1", "live_metrics=0", "live_metrics=1&live_metrics=1",
    "new_min_cap=1", "window=1h&new_min_cap=10", "window=24h&new_min_cap=-1", "window=24h&new_min_cap=",
    "window=24h&new_min_cap=1e3", "window=24h&new_min_cap=1&new_min_cap=2", "window=24h&new_min_cap=1.0000000000001",
    "window=24h&graduating_age_minutes=5", "window=24h&new_progress_bps=5000", "window=24h&new_trade_seconds=60", "window=24h&new_min_holders=2.5",
    "window=24h&new_verified=0", "window=24h&holders=25",
  ]) {
    assert.throws(() => parseAppHomeRequest(new URLSearchParams(query)), { name: "SocialRouteError", code: "invalid_parameter" }, query);
  }
});

test("Trending's coins read takes every Trending window; the other social Home reads still refuse 5m and 6h", () => {
  const presale = `0x${"a".repeat(64)}`;
  for (const window of ["5m", "6h"]) {
    const reads: ReadonlyArray<readonly [string, () => unknown, string]> = [
      ["/home/coins", () => parseHomeCoinsWindow(new URLSearchParams({ presale, window })), "invalid_parameter"],
      ["/home/activity", () => parseThreadQuery(new URLSearchParams({ presale, window })), "invalid_parameter"],
      ["/home/traders", () => parseTradersQuery(new URLSearchParams({ window })), "invalid_parameter"],
      ["/home/activity-stream", () => parseActivityStreamQuery(new URLSearchParams({ window })), "invalid_parameter"],
      // A JSON body: its closed schema refuses the whole request.
      ["/home/following", () => parseFollowingRequest({ mode: "tape", window }), "invalid_request"],
    ];
    for (const [route, read, code] of reads) assert.throws(read, { name: "SocialRouteError", code }, `${route} ${window}`);
  }
  for (const window of HOME_TRENDING_WINDOWS) assert.equal(parseHomeQuery(new URLSearchParams({ window })).window, window);
});

test("links: the creator's own first, else the on-chain description's https links; junk is dropped", () => {
  const description = `A coin||${JSON.stringify({ twitter: "https://x.com/chain", telegram: "http://t.me/insecure", website: "https://chain.example/" })}`;
  assert.deepEqual(linksOf({ site: "https://own.example/", x_handle: "@own_handle", telegram: "", description }), {
    x: "https://x.com/own_handle", telegram: null, website: "https://own.example/",
  });
  assert.deepEqual(linksOf({ site: null, x_handle: "not a handle!", telegram: null, description }), {
    x: "https://x.com/chain", telegram: null, website: "https://chain.example/",
  });
  // 400 emoji encode past the response's 2,040 characters: that link goes, the others stay.
  const long = `A coin||${JSON.stringify({ twitter: "https://x.com/chain", website: `https://chain.example/${"🚀".repeat(400)}` })}`;
  assert.deepEqual(linksOf({ site: null, x_handle: null, telegram: null, description: long }), {
    x: "https://x.com/chain", telegram: null, website: null,
  });
});

test("a row streams from its curve until it migrates, then from its DEX pool", () => {
  const id = (digit: string) => `0x${digit.repeat(64)}`;
  assert.equal(livePoolKey({ curve_lifecycle: "live", launch_id: id("a"), venue: "blast_curve", pool_id: id("a") }), `blast_curve:${id("a")}`);
  assert.equal(livePoolKey({ curve_lifecycle: "migration_ready", launch_id: id("a"), venue: "blast_curve", pool_id: id("a") }), `blast_curve:${id("a")}`);
  assert.equal(livePoolKey({ curve_lifecycle: "migrated", launch_id: id("a"), venue: "cetus", pool_id: id("b") }), `cetus:${id("b")}`);
  assert.equal(livePoolKey({ curve_lifecycle: null, launch_id: null, venue: "bluefin", pool_id: id("c") }), `bluefin:${id("c")}`);
  assert.equal(livePoolKey({ curve_lifecycle: null, launch_id: null, venue: "aftermath", pool_id: id("c") }), null, "a venue the stream does not carry");
  assert.equal(livePoolKey({ curve_lifecycle: null, launch_id: null, venue: "cetus", pool_id: null }), null);
  // A quiet coin's last trades come from every pool it has had, the live one first.
  const graduated = { coin_type: "0xa::a::A", curve_lifecycle: "migrated", launch_id: id("a"), venue: "cetus", pool_id: id("b") };
  assert.deepEqual(tradedPoolKeys(graduated), [`cetus:${id("b")}`, `blast_curve:${id("a")}`]);
  assert.deepEqual(tradedPoolKeys({ ...graduated, curve_lifecycle: "live" }), [`blast_curve:${id("a")}`]);
  assert.deepEqual(tradedPoolKeys({ ...graduated, launch_id: null, pool_id: null }), []);
  const [chart, tape] = indexedPoolCoin(listedType("BROOK"))!.poolKeys;
  const listed = { coin_type: listedType("BROOK"), curve_lifecycle: null, launch_id: null, venue: "cetus", pool_id: chart.slice("cetus:".length) };
  assert.deepEqual(tradedPoolKeys(listed), [chart, tape], "a tracked coin's second pool");
});
