import { parseAppHomeRequest } from "@blast/server/modules/social/home/app-home-request.ts";
import assert from "node:assert/strict";
import test from "node:test";

import { appHomeFilterParams } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { livePoolKey } from "@blast/server/modules/social/home/coins.ts";
import { appHomeColumns, linksOf } from "@blast/server/modules/social/home/app-home.ts";
import { scopedHomeCoinsSql } from "@blast/server/modules/social/home/sql.ts";
import { Params } from "@blast/core/modules/social/presales/sql.ts";
import { parseActivityStreamQuery } from "@blast/server/modules/social/home/activity-stream.ts";
import { parseHomeCoinsWindow, type Candidate } from "@blast/server/modules/social/home/coins.ts";
import { parseFollowingRequest } from "@blast/server/modules/social/home/following.ts";
import { parseHomeQuery } from "@blast/server/modules/social/home/rank.ts";
import { parseThreadQuery } from "@blast/server/modules/social/home/thread.ts";
import { parseTradersQuery } from "@blast/server/modules/social/home/traders.ts";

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

test("New keeps the live curves under 40 %, Graduating the fullest, each ordered, 20 rows, no presales", () => {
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
  // Fullest first, and "under-cut" is Graduating's: New's base never read it.
  assert.deepEqual(names(columns.graduating), ["ready", "almost", "at-cut", "under-cut"]);
  assert.deepEqual(names(columns.graduated), ["high", "low"]);
});

test("Graduating has no floor: with every curve under 40 % it lists the fullest New does not show", () => {
  const columns = appHomeColumns({
    new: base([curve("youngest", 100, 9), curve("older", 3_000, 1)]),
    graduating: base([curve("fullest", 3_500, 2), curve("older", 3_000, 1)]),
    all: base([]),
  }, "1h");
  assert.deepEqual(names(columns.graduating), ["fullest"]);
  assert.deepEqual(names(columns.new), ["youngest", "older"]);
});

test("Graduating on a 24h read: a curve under 40 % with no trade that day is out and the next one fills its row", () => {
  const day = bounds.clockMs - 86_400_000;
  const columns = appHomeColumns({
    new: base([]),
    graduating: base([
      curve("quiet", 3_500, 1, { lastTradeMs: day - 1 }),
      curve("past-cut", 4_500, 2),
      curve("trading", 3_000, 3, { lastTradeMs: day + 1 }),
      curve("never", 2_000, 4),
    ]),
    all: base([]),
  }, "24h");
  assert.deepEqual(names(columns.graduating), ["past-cut", "trading"]);
  assert.deepEqual(names(appHomeColumns({ new: base([]), graduating: base([curve("quiet", 3_500, 1, { lastTradeMs: day - 1 })]), all: base([]) }, "1h").graduating), ["quiet"],
    "a shorter window's last trade cannot tell a day");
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

test("a graduated coin whose old curve row still reads live is in neither Graduating nor New", () => {
  // 20 graduated coins rank above "moved", so Graduated's page does not show it; "keyed" carries a presale key.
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

test("the social Home reads still refuse 5m and 6h: only the app Home takes them", () => {
  const presale = `0x${"a".repeat(64)}`;
  for (const window of ["5m", "6h"]) {
    const reads: ReadonlyArray<readonly [string, () => unknown, string]> = [
      ["/api/social/home", () => parseHomeQuery(new URLSearchParams({ window })), "invalid_parameter"],
      ["/home/coins", () => parseHomeCoinsWindow(new URLSearchParams({ presale, window })), "invalid_parameter"],
      ["/home/activity", () => parseThreadQuery(new URLSearchParams({ presale, window })), "invalid_parameter"],
      ["/home/traders", () => parseTradersQuery(new URLSearchParams({ window })), "invalid_parameter"],
      ["/home/activity-stream", () => parseActivityStreamQuery(new URLSearchParams({ window })), "invalid_parameter"],
      // A JSON body: its closed schema refuses the whole request.
      ["/home/following", () => parseFollowingRequest({ mode: "tape", window }), "invalid_request"],
    ];
    for (const [route, read, code] of reads) assert.throws(read, { name: "SocialRouteError", code }, `${route} ${window}`);
  }
  assert.equal(parseHomeQuery(new URLSearchParams({ window: "1h" })).window, "1h");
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

test("Graduating's base puts curves past the cut or traded that day first, and only when asked to", () => {
  const keep = { fromMs: 1, toMs: 2, marketCheckpoint: 3, kinds: ["trade_buy"] };
  const kept = scopedHomeCoinsSql({ kind: "discover", progress: { limit: 40, keep } }, new Params());
  assert.match(kept, /lp\.quote_reserve >= 0\.4 \* lp\.graduation_target OR EXISTS \(SELECT 1 FROM chain_read_v1\.activity a/);
  assert.match(kept, /ORDER BY c\.recently_traded DESC,c\.filled DESC/);
  assert.match(kept, /LIMIT 40/);
  const plain = scopedHomeCoinsSql({ kind: "discover", progress: { limit: 40 } }, new Params());
  assert.doesNotMatch(plain, /quote_reserve >= 0\.4/);
});
