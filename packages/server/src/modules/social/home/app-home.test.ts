import { parseAppHomeRequest } from "@blast/server/modules/social/home/app-home-request.ts";
import assert from "node:assert/strict";
import test from "node:test";

import { HOME_TRENDING_WINDOWS } from "@blast/core/modules/social/contracts/home.ts";
import { appHomeFilterParams } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { CORE_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { appHomeBaseReads, appHomeColumns, linksOf } from "@blast/server/modules/social/home/app-home.ts";
import { scopedHomeCoinsSql } from "@blast/server/modules/social/home/sql.ts";
import { Params } from "@blast/core/modules/social/presales/sql.ts";
import { parseActivityStreamQuery } from "@blast/server/modules/social/home/activity-stream.ts";
import { livePoolKey, parseHomeCoinsWindow, selectHomeDiscoverPage, tradedPoolKeys, type Candidate } from "@blast/server/modules/social/home/coins.ts";
import { parseFollowingRequest } from "@blast/server/modules/social/home/following.ts";
import { parseHomeQuery } from "@blast/server/modules/social/home/rank.ts";
import { parseThreadQuery } from "@blast/server/modules/social/home/thread.ts";
import { parseTradersQuery } from "@blast/server/modules/social/home/traders.ts";

const bounds = { clockMs: 10_000_000, marketCheckpoint: 1 };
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
const sale = (id: string, raised: number, target: number, over: Record<string, unknown> = {}) => ({
  coinType: `0x${id}::c::C`, score: 0, inputs: active, latestMs: null, launchedMs: null, progressBps: null, marketCapUsd: null,
  facts: { ...facts, coin_type: `0x${id}::c::C`, presale_id: `0x${id}`, lifecycle: "open", curve_lifecycle: null,
    start_ms: String(bounds.clockMs - 1_000), end_ms: String(bounds.clockMs + 3_600_000), raised: String(raised), raise_target: String(target), ...over },
}) as unknown as Candidate;
const base = (candidates: readonly Candidate[]) => ({ candidates, bounds } as never);
const names = (rows: readonly Candidate[]) => rows.map((row) => row.coinType);

test("the route and the Dev publisher read the whole list with the presales raising now", () => {
  const context = { nowMs: 1, hiddenKinds: [], terms: null, includePresales: false };
  const { new: fresh, graduating, all } = appHomeBaseReads(context);
  assert.deepEqual([fresh, graduating], [["app_new", context], ["app_graduating", context]]);
  assert.deepEqual(all, ["all", { ...context, includePresales: "raising" }]);
  assert.deepEqual(Object.values(appHomeBaseReads(context, { new: { min_cap: 1 }, graduating: { min_cap: 1 } })).map(([stage]) => stage), ["app_new_filtered", "app_graduating_filtered", "all"]);
});

test("Trending excludes majors before counting and assigning paid seats", () => {
  const asset = (symbol: string) => CORE_COINS.find(c => c.symbol === symbol)!.coinType;
  const order = [asset("hashiBTC"), asset("DEEP"), asset("ONE"), asset("FAITH"), "third", "fourth", "fifth", "paid"];
  const candidates = order.map((key, index) => ({ ...traded(key, 1), inputs: { ...active, volume: 100 - index } }));
  const source = { candidates, bounds: { ...bounds, presaleCheckpoint: 1 }, promoted: [{ coinKey: "paid", startedAtMs: 1, endsAtMs: 20_000_000 }] };
  const query = parseHomeQuery(new URLSearchParams("community_only=1&sort=trending&limit=5"));
  const first = selectHomeDiscoverPage(source, query, null);
  assert.deepEqual(names(first.page), [asset("ONE"), "paid", asset("FAITH"), "third", "fourth"]);
  assert.deepEqual([first.total, first.pages], [6, 2]);
  assert.deepEqual(names(selectHomeDiscoverPage(source, { ...query, page: 2 }, null).page), ["fifth"]);
  const all = parseHomeQuery(new URLSearchParams("sort=trending&limit=5"));
  assert.equal(selectHomeDiscoverPage(source, all, null).total, 8);
});

test("New and Bonding rank live curves by fill before taking 20", () => {
  // 25 live curves launched in order, followed by one with higher fill.
  const fresh = Array.from({ length: 25 }, (_, index) => curve(`new-${index + 1}`, 100 * index, 25 - index));
  const columns = appHomeColumns({
    new: base([...fresh, curve("recent", 5_000, 99), curve("unknown-target", null, 98), curve("ready", 10_000, 97)]),
    graduating: base([
      curve("older", 7_000, 1),
      curve("recent", 5_000, 99),
      curve("ready", 10_000, 2),
      curve("almost", 9_900, 3),
    ]),
    all: base([
      traded("low", 10),
      traded("high", 90),
      curve("live", 9_000, 5),
      sale("9a", 100, 10_000),
      traded("catalog", 95, { tracked_pool_only: true, curve_lifecycle: null }),
    ]),
  }, "1h");
  assert.deepEqual(names(columns.new), [...Array.from({ length: 19 }, (_, index) => `new-${25 - index}`), "0x9a::c::C"], "the raising presale keeps its place");
  assert.deepEqual(names(columns.graduating), ["ready", "almost", "older", "recent"]);
  assert.deepEqual(names(columns.graduated), ["high", "low"]);
});

test("a presale raising now sits in New or Bonding by its fill; one not raising is on no lane", () => {
  const past = { end_ms: String(bounds.clockMs - 1) };
  const bases = {
    new: base([curve("curve-new", 1_000, 5)]),
    graduating: base([curve("curve-bond", 6_000, 1)]),
    all: base([
      traded("coin", 50),
      sale("a1", 1_000, 10_000),
      sale("b2", 7_000, 10_000),
      sale("c3", 25_000, 20_000, { ...past, lifecycle: "funded" }),
      sale("c4", 20_000, 20_000, past),
      sale("d4", 0, 10_000, { start_ms: String(bounds.clockMs + 60_000) }),
      sale("d5", 9_000, 10_000, past),
      sale("e5", 9_000, 10_000, { lifecycle: "cancelled" }),
      sale("f6", 1, 0),
    ]),
  };
  const columns = appHomeColumns(bases, "24h");
  assert.deepEqual(names(columns.new), ["0xa1::c::C", "curve-new"], "an equal fill puts the newest opening first");
  assert.deepEqual(names(columns.graduating), ["0xc3::c::C", "0xc4::c::C", "0xb2::c::C", "curve-bond"]);
  assert.deepEqual(columns.graduating.map((row) => row.progressBps), [10_000, 10_000, 7_000, 6_000]);
  assert.deepEqual(names(columns.graduated), ["coin"]);
  const filtered = appHomeColumns(bases, "24h", { new: { min_cap: 1 }, graduating: { progress_bps: 6_500 } });
  assert.deepEqual(names(filtered.new), [], "a sale has no market cap to match");
  assert.deepEqual(names(filtered.graduating), ["0xc3::c::C", "0xc4::c::C", "0xb2::c::C"]);
});

test("a full New lane keeps a place for a presale nobody has backed yet, for five at most", () => {
  const curves = Array.from({ length: 25 }, (_, index) => curve(`c${index}`, 4_900 - index, 1));
  const lane = (...sales: readonly Candidate[]) => names(appHomeColumns({ new: base(curves), graduating: base([]), all: base(sales) }, "24h").new);
  assert.deepEqual(lane(sale("a1", 0, 10_000)), [...names(curves).slice(0, 19), "0xa1::c::C"]);
  const seven = Array.from({ length: 7 }, (_, index) => sale(`a${index}`, 10 * index, 10_000));
  assert.deepEqual(lane(...seven), [...names(curves).slice(0, 15), ...["a6", "a5", "a4", "a3", "a2"].map((id) => `0x${id}::c::C`)]);
});

test("New breaks equal fill by newest launch then coin type, regardless of holders", () => {
  const columns = appHomeColumns({
    new: base([curve("older", 4_800, 1, { holders: 500 }), curve("b", 4_800, 2), curve("a", 4_800, 2), curve("latest", 4_799, 3)]),
    graduating: base([]), all: base([]),
  }, "24h");
  assert.deepEqual(names(columns.new), ["a", "b", "older", "latest"]);
});

test("49.99% belongs to New, 50% belongs to Bonding, and unknown progress is excluded", () => {
  const columns = appHomeColumns({
    new: base([curve("youngest", 4_999, 9), curve("older", 5_000, 1), curve("unknown", null, 2)]),
    graduating: base([curve("zero", 0, 3), curve("fullest", 6_000, 2), curve("older", 5_000, 1), curve("youngest", 4_999, 9)]),
    all: base([]),
  }, "1h");
  assert.deepEqual(names(columns.graduating), ["fullest", "older"]);
  assert.deepEqual(names(columns.new), ["youngest"]);
});

test("Bonding keeps quiet curves ahead of less-filled curves", () => {
  const day = bounds.clockMs - 86_400_000;
  const read = (window: "24h" | "1h") => names(appHomeColumns({
    new: base([]),
    graduating: base([curve("traded-today", 5_400, 2), curve("quiet", 5_500, 1, { lastTradeMs: day - 1 }), curve("never", 5_100, 4)]),
    all: base([]),
  }, window).graduating);
  assert.deepEqual(read("24h"), ["quiet", "traded-today", "never"]);
  assert.deepEqual(read("1h"), read("24h"));
});

test("Bonding breaks equal fill by coin type", () => {
  const columns = appHomeColumns({
    new: base([]),
    graduating: base([curve("b", 5_000, 2, { marketCapUsd: 200_000 }), curve("a", 5_000, 1, { marketCapUsd: 1_000 })]),
    all: base([]),
  }, "24h");
  assert.deepEqual(names(columns.graduating), ["a", "b"]);
});

test("Bonding wins across separately refreshed bases even when filtered out", () => {
  const columns = appHomeColumns({
    new: base([curve("crossing", 4_999, 50)]),
    graduating: base([curve("crossing", 5_000, 50), curve("moved", 9_900, 3)]),
    all: base([traded("moved", 90)]),
  }, "1h");
  assert.deepEqual(names(columns.graduated), ["moved"]);
  assert.deepEqual(names(columns.graduating), ["crossing"]);
  assert.deepEqual(names(columns.new), []);
  const filtered = appHomeColumns({
    new: base([curve("crossing", 4_999, 50)]), graduating: base([curve("crossing", 5_000, 50)]), all: base([]),
  }, "24h", { graduating: { progress_bps: 7_500 } });
  assert.deepEqual(filtered, { new: [], graduating: [], graduated: [] });
});

test("a newer sell below 50% wins over stale Bonding but never reverses migration readiness", () => {
  const columns = appHomeColumns({
    new: { candidates: [curve("sold", 4_999, 1), curve("ready", 1, 2)], bounds: { ...bounds, marketCheckpoint: 2 } } as never,
    graduating: base([curve("sold", 5_000, 1), curve("ready", 10_000, 2)]),
    all: base([]),
  }, "24h");
  assert.deepEqual(names(columns.new), ["sold"]);
  assert.deepEqual(names(columns.graduating), ["ready"]);
});

test("Bonding overflow never spills into New", () => {
  const full = Array.from({ length: 20 }, (_, index) => curve(`full-${index}`, 9_000 - index, index + 100));
  const columns = appHomeColumns({
    new: base([curve("fresh", 100, 1), curve("lagging", 5_000, 2)]),
    graduating: base([...full, curve("lagging", 5_000, 2)]),
    all: base([]),
  }, "1h");
  assert.equal(columns.graduating.length, 20);
  assert.equal(names(columns.graduating).includes("lagging"), false);
  assert.deepEqual(names(columns.new), ["fresh"]);
});

test("a graduated coin whose cached curve row still reads live (cache skew) is in neither Graduating nor New", () => {
  // Models skew between the curve read and the graduated read: SQL already drops graduated coins, but the two
  // reads are cached separately, so for a moment a coin can be in both. 20 graduated coins rank above "moved", so Graduated's page does not show it; "keyed" carries a presale key.
  const ranked = Array.from({ length: 20 }, (_, index) => traded(`top-${index}`, 100 + index));
  const columns = appHomeColumns({
    new: base([curve("fresh", 100, 1), curve("keyed", 50, 2)]),
    graduating: base([curve("moved", 9_000, 3), curve("keyed", 50, 2), curve("filling", 5_000, 4)]),
    all: base([...ranked, traded("moved", 1), traded("keyed", 1, { presale_id: "0xsale" })]),
  }, "1h");
  assert.equal(names(columns.graduated).includes("moved"), false);
  assert.deepEqual(names(columns.graduating), ["filling"]);
  assert.deepEqual(names(columns.new), ["fresh"]);
});

test("window: 5m and 6h are accepted, 1h is the default, anything else is refused", () => {
  assert.equal(parseAppHomeRequest(new URLSearchParams("window=5m")).window, "5m");
  assert.equal(parseAppHomeRequest(new URLSearchParams("window=6h")).window, "6h");
  assert.equal(parseAppHomeRequest(new URLSearchParams("")).window, "1h");
  assert.equal(parseAppHomeRequest(new URLSearchParams("window=24h&dex_swaps=1&live_metrics=1")).window, "24h");
  assert.equal(parseAppHomeRequest(new URLSearchParams("window=24h&dex_swaps=1&dex_sides=1")).window, "24h");
  for (const query of [
    "window=7d", "window=1h&window=24h", "window=1h&sort=newest", "dex_swaps=0", "dex_swaps=1&dex_swaps=1",
    "dex_sides=1", "dex_swaps=1&dex_sides=0", "dex_swaps=1&dex_sides=1&dex_sides=1", "live_metrics=0", "live_metrics=1&live_metrics=1",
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
  const wal = {
    coin_type: "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL", curve_lifecycle: null, launch_id: null,
    venue: "cetus", pool_id: "0x72f5c6eef73d77de271886219a2543e7c29a33de19a6c69c5cf1899f729c3f17",
  };
  assert.deepEqual(tradedPoolKeys(wal), [`cetus:${wal.pool_id}`, "bluefin:0xe60bc7ade245b9f35b49686dfab0a18e5ca9176d49bef1b90f60d67d06315ff0"], "a tracked coin's second pool");
});

test("Launches filters select from the candidate base before the 20-row response limit", () => {
  const ordinary = Array.from({ length: 25 }, (_, index) => curve(`new-${index}`, 100, bounds.clockMs - index * 1_000, {
    marketCapUsd: 3_000, holders: 5,
  }));
  const match = curve("matching", 100, bounds.clockMs - 40_000, { marketCapUsd: 4_000, holders: 250 });
  const unpriced = curve("unpriced", 100, bounds.clockMs - 41_000, { marketCapUsd: null, holders: 1_000 });
  const bases = { new: base([...ordinary, match, unpriced]), graduating: base([]), all: base([]) };
  assert.ok(!names(appHomeColumns(bases, "24h").new).includes("matching"));
  assert.deepEqual(names(appHomeColumns(bases, "24h", {
    new: { min_cap: 4_000, max_cap: 5_000, min_holders: 250, age_minutes: 1 },
  }).new), ["matching"]);
  assert.deepEqual(names(appHomeColumns(bases, "24h", { new: { age_minutes: 0 } }).new), ["new-0"]);
  assert.deepEqual(names(appHomeColumns(bases, "24h", { new: { verified: 1 } }).new), []);
});

test("Launches filter keys are canonical and reject unsuitable lane parameters", () => {
  const first = parseAppHomeRequest(new URLSearchParams("window=24h&graduated_trade_seconds=60&new_min_cap=004000&new_max_cap=3000"));
  const equivalent = parseAppHomeRequest(new URLSearchParams("new_max_cap=3000&new_min_cap=4000&window=24h&graduated_trade_seconds=60"));
  assert.equal(appHomeFilterParams(first.filters).toString(), appHomeFilterParams(equivalent.filters).toString());
  assert.deepEqual(first.filters, { new: { min_cap: 4_000, max_cap: 3_000 }, graduated: { trade_seconds: 60 } });
  for (const bad of ["window=1h&new_min_cap=500", "window=24h&new_trade_seconds=60", "window=24h&graduating_min_holders=-1",
    "window=24h&graduated_min_holders=1.5", "window=24h&new_min_cap=1&new_min_cap=2", "window=24h&new_max_cap=invalid"]) {
    assert.throws(() => parseAppHomeRequest(new URLSearchParams(bad)), { code: "invalid_parameter" }, bad);
  }
});

test("Bonding takes the fullest candidates without a recent-trade boost", () => {
  const sql = scopedHomeCoinsSql({ kind: "discover", progress: { limit: 40 } }, new Params());
  assert.match(sql, /FALSE AS recently_traded/);
  assert.match(sql, /ORDER BY least\(10000, floor\(c\.filled \* 10000\)\) DESC/);
  assert.match(sql, /DESC,c.sale_token COLLATE "C"\s+LIMIT 40/);
});
