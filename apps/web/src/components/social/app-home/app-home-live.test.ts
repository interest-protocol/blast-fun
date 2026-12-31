import assert from "node:assert/strict";
import test from "node:test";

import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_NEW_SPAN_MS } from "@blast/core/modules/social/contracts/home.ts";
import type { CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { DiscoveryRow } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { homeLaneCoinOf, type HomeLaneCoin, type HomeLaneStat, type HomeLaneView } from "@blast/core/modules/social/contracts/home-lanes.ts";

import { liveCoinStats, newerStats, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import {
  advanceLifecycle, exclusiveLanes, GRADUATED_ARRIVAL_MS, extendTrail, laneArrivals, laneBoard, laneHealth, laneRowOf, laneStat, laneStats, launchRowOf, liveBoard, mergeStat, noteHomeTrade, reconcileHomeTrade,
  resumedTrail, rowPool, statArrival, streamHealth, trackPoolFeed, TRAIL_STEP_MS, statKey, viewedPools, visibleArrivals, withLegacyPoolMetrics, type LiveStat, withLiveRaises,
} from "./app-home-live.ts";
import { liveFigures, memoizeFigures } from "./app-home-model.ts";
import { paidCoins, seatPaidCoins } from "./paid-places.ts";
import { rowBuy } from "./phone-home-model.ts";

const NOW = 1_800_000_000_000;
const ID = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

function coin(n: number, over: Partial<Record<keyof AppHomeCoin, unknown>> = {}): AppHomeCoin {
  return {
    presale_id: null, coin_type: `${ID(n)}::c::C`, symbol: `C${n}`, launch_id: ID(n + 1000), lifecycle: "live",
    curve: { lifecycle: "live", progress_bps: 2_000, quote_remaining: null }, progress_bps: 2_000, pool_key: `blast_curve:${ID(n + 1000)}`,
    ...over,
    // The window's trade count, which decides whether a percentage means anything (`tradedIn`).
    activity: { events: 7 },
  } as unknown as AppHomeCoin;
}

test("a classified trade works on its own and shares one cue with the first physical fill", () => {
  const alias = "43:1:4294967295:0";
  const fill = "43:1:3:0";
  const laterFill = "43:1:4:0";

  const classified = reconcileHomeTrade(undefined, alias, false);
  assert.equal(classified.id, alias, "the classified fallback needs no physical subscription");
  const matched = reconcileHomeTrade(classified.group, fill, true);
  assert.equal(matched.id, alias, "the first physical fill keeps the shown cue");
  assert.equal(reconcileHomeTrade(matched.group, laterFill, true).id, laterFill);
  assert.equal(reconcileHomeTrade(matched.group, fill, true).id, alias, "a replay keeps the same identity");

  const physical = reconcileHomeTrade(undefined, fill, true);
  assert.deepEqual(reconcileHomeTrade(physical.group, alias, false), { group: physical.group, id: fill, actorOnly: true });
  assert.equal(reconcileHomeTrade(physical.group, laterFill, true).id, laterFill);
  assert.deepEqual(reconcileHomeTrade(physical.group, "43:1:4:1", false), { group: physical.group, id: laterFill });
});

test("a list pops a trade whose fill another list recorded first, and pops each trade once", () => {
  const groups = new Map();
  const posts = new Map();
  const list = new Map();
  const fill = { cursor: "43:1:3:0", side: "buy", quoteKey: "sui", venue: "cetus", physical: true } as const;
  const whole = { cursor: "43:1:4294967295:0", side: "buy", quoteKey: "sui", actor: "0xabc", physical: false } as const;

  assert.equal(noteHomeTrade({ seen: posts, groups }, "coin", fill).pop, true, "Posts records the fill");
  const late = noteHomeTrade({ seen: list, groups }, "coin", whole);
  assert.deepEqual([late.id, late.actorOnly, late.pop], ["43:1:3:0", true, true], "a list switched in after the fill still pops it");
  assert.equal(noteHomeTrade({ seen: list, groups }, "coin", fill).pop, false, "the same trade does not pop twice");
  assert.equal(noteHomeTrade({ seen: posts, groups }, "coin", whole).pop, false, "nor in Posts");
  assert.deepEqual([late.trader, noteHomeTrade({ seen: list, groups }, "coin", fill).venue], ["0xabc", "cetus"], "trader and venue merge");
});

test("a residual without an event slot keeps its own cue in either arrival order", () => {
  const fill = "43:1:3:0";
  const residual = "43:1:4294967295:1";
  const direct = reconcileHomeTrade(undefined, fill, true);
  assert.deepEqual(reconcileHomeTrade(direct.group, residual, false), { group: direct.group, id: residual });

  const inferred = reconcileHomeTrade(undefined, residual, false);
  assert.equal(inferred.id, residual);
  assert.equal(reconcileHomeTrade(inferred.group, fill, true).id, fill);
});

function frame(n: number, over: Partial<CoinStatsFrame> = {}): CoinStatsFrame {
  return {
    type: "coin_stats", coin: `${ID(n)}::c::C`, pool_key: `blast_curve:${ID(n + 1000)}`, checkpoint: 100, timestamp_ms: NOW, cursor: "100:0:0", provenance: null,
    lifecycle: "live", market: { market_cap_usd: "9000.00", change_24h_bps: "350" }, holders: 12, progress_bps: 2_500,
    windows: { "1h": { volume_usd: "40.00", change_bps: "120" } },
    ...over,
  } as CoinStatsFrame;
}

test("the Home preview receives both dev trade totals from the same holder update", async () => {
  const { traderHealthOf } = await import("./trader-stats.ts");
  const first = mergeStat(undefined, frame(1, {
    health: { dev_bps: 100, dev_sold: true, dev_bought_bps: "500", dev_sold_meme_bps: "300" },
  }));
  const health = traderHealthOf(first, "24h", NOW);
  assert.equal(health.devBoughtBps, "500");
  assert.equal(health.devSoldBps, "300");
  const next = mergeStat(first, frame(1, {
    timestamp_ms: NOW + 100, checkpoint: 101, health: { dev_bps: 90, dev_sold: true, dev_bought_bps: "500" },
  }));
  assert.equal(traderHealthOf(next, "24h", NOW + 100).devSoldBps, undefined);
});

function stat(over: Partial<HomeLaneStat> = {}): HomeLaneStat {
  return { k: 100, t: NOW, l: "live", m: "9000.00", c: 350, h: 12, p: 2_500, w: { "1h": ["40.00", 120] }, ...over };
}

function laneCoin(n: number, i: number, over: Partial<HomeLaneCoin> = {}): HomeLaneCoin {
  return {
    i, coin: `${ID(n)}::c::C`, sym: `C${n}`, name: `Coin ${n}`, dec: 9, x: "live", venue: "blast_curve", tr: true, born: NOW - n,
    pool: `blast_curve:${ID(n + 1000)}`, q: 0, cl: "live", s: stat({ k: 0 }), ...over,
  };
}

function view(coins: readonly HomeLaneCoin[], seq = 1): HomeLaneView {
  const ids = coins.map((each) => each.i);
  return { coins: new Map(coins.map((each) => [each.i, each])), order: { "5m": ids, "1h": ids, "6h": ids.toReversed(), "24h": ids }, seq };
}

const graduate = (n: number) => coin(n, { lifecycle: "migrated", curve: { lifecycle: "migrated" }, progress_bps: null, pool_key: `cetus:${ID(n)}` });
const live = (over: Partial<LiveStat> = {}): LiveStat => ({ ...laneStat(stat())!, ...over });
const stats = (entries: readonly (readonly [number, LiveStat])[]) => new Map(entries.map(([n, stat]) => [statKey(`${ID(n)}::c::C`), stat]));

test("a frame without a market cap never makes the price it leaves look newer", async () => {
  const { liveFigures } = await import("./app-home-model.ts");
  const row = { ...coin(1), activity: { ...coin(1).activity, window: "24h" as const, to_ms: NOW - 200_000, bought: [], sold: [], committed: [] }, price_usd: "2", price_as_of_ms: NOW - 200_000, decimals: 9, live_inputs: { circulating_supply: "1000000000000", open_1h_usd: null, open_24h_usd: null, baselines_until_ms: NOW } };
  const old = mergeStat(undefined, frame(1, { timestamp_ms: NOW - 150_000, market: { market_cap_usd: "3000.00", change_24h_bps: "350" } }));
  const now = mergeStat(old, frame(1, { checkpoint: 101, market: { change_24h_bps: "360" } } as Partial<CoinStatsFrame>));
  const figures = liveFigures(row as never, { stat: now, nowMs: NOW });
  assert.deepEqual([figures.priceUsd, figures.priceAtMs, figures.asOfMs, figures.changeBps], ["3", NOW - 150_000, NOW, null]);
  assert.equal(mergeStat(now, frame(1, { checkpoint: 102, timestamp_ms: NOW + 5 })).capAtMs, undefined, "a new one is as new as its frame");
});

test("a cap and a move the server takes back leave the row, and the board's older ones don't come back", async () => {
  const { liveFigures } = await import("./app-home-model.ts");
  const { applyHomeLaneFrame, EMPTY_HOME_LANE } = await import("@blast/core/modules/social/contracts/home-lanes.ts");
  const frames = (seq: number, body: object) => ({ lane: "new", seq, ...body }) as unknown as Parameters<typeof applyHomeLaneFrame>[1];
  const known = laneCoin(1, 0, { s: stat({ t: NOW - 5_000, m: "80.00", c: 400, w: { "24h": ["42.00", 400], "1h": ["40.00", 120] } }) });
  const lane = applyHomeLaneFrame(EMPTY_HOME_LANE, frames(1, { part: [0, 1], add: [known], order: view([known]).order }))!;
  const lost = applyHomeLaneFrame(lane, frames(2, { add: [{ ...known, s: stat({ k: 101, m: null, c: null, w: { "24h": [null, null], "1h": [null, null] } }) }] }))!;
  const row = { ...coin(1), activity: { ...coin(1).activity, window: "24h" as const, to_ms: NOW - 9_000, bought: [], sold: [], committed: [] }, price_usd: "7", market_cap_usd: "77.00", change_24h_bps: 200, price_as_of_ms: NOW - 9_000 };
  const shown = (state: typeof lane, window: "24h" | "1h") => {
    const figures = liveFigures(row as never, { stat: laneStats({ new: state.view! }).get(statKey(row.coin_type))!, window, nowMs: NOW });
    return [figures.marketCapUsd, figures.changeBps];
  };
  assert.deepEqual([shown(lane, "24h"), shown(lane, "1h")], [["80.00", 400], ["80.00", 120]]);
  assert.deepEqual([shown(lost, "24h"), shown(lost, "1h")], [[null, null], [null, null]]);
});

test("a lane that dates each figure: only a newer one takes a figure's place, and an unknown one stays unknown", async () => {
  const { liveFigures } = await import("./app-home-model.ts");
  const { applyHomeLaneFrame, EMPTY_HOME_LANE } = await import("@blast/core/modules/social/contracts/home-lanes.ts");
  const READ = NOW - 9_000;
  const row = { ...coin(1), activity: { ...coin(1).activity, window: "24h" as const, to_ms: READ, bought: [{ usd: "50.00", usd_complete: true, atoms: "1" }], sold: [], committed: [] }, price_usd: "7", market_cap_usd: "77.00", change_24h_bps: 200, price_as_of_ms: READ };
  const dated = (over: Partial<HomeLaneStat>) => laneCoin(1, 0, { s: stat({ w: { "24h": ["42.00", 350], "5m": ["2.00", null] }, at: {}, ...over }) });
  const open = (first: Partial<HomeLaneStat>, ...later: readonly Partial<HomeLaneStat>[]) => {
    const frames = [{ part: [0, 1], add: [dated(first)], order: view([dated(first)]).order }, ...later.map((over) => ({ stat: [{ ...dated(over).s, i: 0 }] }))];
    const state = frames.reduce((held, body, seq) => applyHomeLaneFrame(held, { lane: "new", seq, ...body } as never)!, EMPTY_HOME_LANE);
    return laneStats({ new: state.view! }).get(statKey(row.coin_type))!;
  };
  const shown = (...stats: Parameters<typeof open>) => {
    const { marketCapUsd, changeBps, volume } = liveFigures(row as never, { stat: open(...stats), window: "24h", nowMs: NOW });
    return [marketCapUsd, changeBps, volume.usd];
  };
  assert.deepEqual(shown({}), ["9000.00", 350, "42.00"]);
  assert.deepEqual(shown({ at: { m: READ - 1, c: READ - 1, "24h": READ - 1 } }), ["77.00", 200, "50"], "older ones under a newer time");
  assert.deepEqual(shown({ m: null, c: null, w: { "24h": [null, null] } }), [null, null, null]);
  assert.deepEqual(shown({ m: null, c: null, w: { "24h": [null, null] }, at: { m: READ, c: READ, "24h": READ } }), [null, null, null], "of the same moment, the stream's word");
  assert.deepEqual(shown({ m: null, c: null, w: { "24h": [null, null] }, at: { m: 0, c: 0, "24h": 0 } }), ["77.00", 200, "50"], "never said");
  // An open tab ends where one that joins now starts, also when the last stat's newest figure is older.
  const last = { k: 101, t: NOW - 5, m: null, c: null, w: { "24h": [null, null] }, at: { m: NOW - 7 } } satisfies Partial<HomeLaneStat>;
  assert.deepEqual(open({}, last), open(last));
  // News of the 5 minutes leaves the day's total and its time alone.
  const { windows } = open({}, { k: 101, t: NOW + 50, w: { "24h": ["42.00", 350], "5m": ["3.00", null] }, at: { m: NOW, c: NOW, "24h": NOW } });
  assert.deepEqual([windows["24h"]?.atMs, windows["5m"]?.atMs, windows["5m"]?.volumeUsd], [NOW, NOW + 50, "3.00"]);
});

test("a dated lane row whose window can't be summed says so, not $0", () => {
  const volume = (w: HomeLaneStat["w"]) => liveFigures(laneRowOf(laneCoin(1, 0, { s: stat({ w, at: {} }) }), "24h")!, { window: "24h", nowMs: NOW, stat: laneStat(stat({ w, at: {} }))! }).volume.usd;
  assert.deepEqual([volume({ "24h": [null, 5] }), volume({ "24h": ["42.00", 5] })], [null, "42.00"]);
});

test("a cap and a move of different trades: the move is measured again at the cap's price, from inside the day alone", () => {
  const DAY = 86_400_000;
  const inputs = { total_supply: null, circulating_supply: "1000000000", open_1h_usd: null, open_24h_usd: "70", baselines_until_ms: NOW + 60_000 };
  const row = { ...coin(1), decimals: 9, activity: { ...coin(1).activity, window: "24h" as const, to_ms: NOW - 9_000, bought: [], sold: [], committed: [] }, price_usd: "80", market_cap_usd: "80.00", change_24h_bps: 1_429, price_as_of_ms: NOW - 9_000, live_inputs: inputs };
  const lane = laneStat(stat({ m: "77.00", c: 5, w: { "24h": ["42.00", 5] } }))!;
  const shown = (over: object, times: object = { changeAtMs: NOW - 10_000 }, nowMs = NOW) => {
    const { marketCapUsd, changeBps } = liveFigures({ ...row, ...over } as never, { stat: { ...lane, ...times }, window: "24h", nowMs });
    return [marketCapUsd, changeBps];
  };
  const move = (over: object, nowMs?: number) => shown(over, undefined, nowMs)[1];
  assert.deepEqual(shown({}, {}), ["77.00", 5], "of one trade, the server's own");
  assert.deepEqual(shown({}, { capAtMs: NOW - 10_000 }), ["80.00", 1_429], "the read's cap is newer than the stream's");
  assert.equal(move({}), 1_000);
  assert.equal(move({ live_inputs: { ...inputs, open_24h_usd: null } }), null, "no exact opening");
  assert.equal(move({ live_inputs: { ...inputs, circulating_supply: null } }), null, "no price for the cap");
  assert.equal(move({ change_24h_from_ms: NOW + 1 }), null, "a price from before the day");
  assert.equal(move({ change_24h_from_ms: NOW - DAY - 150_000 }), null, "a price from after it");
  assert.equal(move({}, NOW + 200_000), null, "an opening read too long ago");
});

test("a lane whose read can't sum the window says so, not $0", () => {
  const volume = (w: HomeLaneStat["w"]) => liveFigures(laneRowOf(laneCoin(1, 0, { s: stat({ k: 0, w }) }), "24h")!, { window: "24h", nowMs: NOW }).volume;
  assert.deepEqual([volume({ "24h": [null, null] }).usd, volume({ "24h": ["42.00", null] }).usd], [null, "42.00"]);
});

test("an unpriced tape tally is live activity for its own window until it expires", () => {
  const row = { ...coin(1), activity: { ...coin(1).activity, window: "24h" as const, to_ms: NOW, bought: [], sold: [], committed: [] } };
  const tally = mergeStat(undefined, frame(1, {
    market: undefined, holders: undefined, windows: undefined,
    window_24h: { buys: 18, sells: 6, trades: 24, volume_usd: null },
  }));
  const price = mergeStat(tally, frame(1, { checkpoint: 101, timestamp_ms: NOW + 100, holders: undefined, windows: undefined }));
  const [retained] = withLegacyPoolMetrics(new Map(), new Map([[row.coin_type, price]])).values();
  assert.ok(retained);
  const fresh = liveFigures(row, { window: "24h", nowMs: NOW + 59_999, stat: retained });
  assert.deepEqual(fresh.tapeTrades, { buys: 18, sells: 6, atMs: NOW });
  assert.equal(fresh.liveTradeWindow, "24h");
  assert.equal(liveFigures(row, { window: "1h", nowMs: NOW + 100, stat: retained }).tapeTrades, undefined);
  const expired = liveFigures(row, { window: "24h", nowMs: NOW + 60_000, stat: retained });
  assert.equal(expired.tapeTrades, undefined);
  assert.equal(expired.liveTradeWindow, null);
});

test("a retained tape cut cannot hide the latest trade from the indexed read", () => {
  const row = {
    ...coin(1, { last_trade_ms: NOW - 1_000 }),
    activity: { ...coin(1).activity, window: "24h" as const, to_ms: NOW, events: 1, bought: [], sold: [], committed: [] },
  };
  const stat = mergeStat(undefined, frame(1, {
    timestamp_ms: NOW - 30_000, windows: undefined,
    window_24h: { buys: 0, sells: 0, trades: 0, volume_usd: null },
  }));
  assert.equal(liveFigures(row, { window: "24h", nowMs: NOW, stat }).tapeTrades, undefined);
});

test("price updates cannot revive an older lane total after a newer full-day curve read", () => {
  const row = {
    ...coin(1, { venue: "blast_curve", last_trade_ms: NOW - 1_000 }),
    activity: { ...coin(1).activity, window: "24h" as const, scope: "pool" as const, to_ms: NOW,
      bought: [{ quote_type: CREATE_SUI_QUOTE_TYPE, quote_symbol: "SUI", quote_decimals: 9, usd: "64.61", usd_complete: true, atoms: "1" }], sold: [], committed: [] },
  };
  const joined = laneStat(stat({ t: NOW - 100, w: { "24h": ["320", 125] }, dv: ["320", true, 100, NOW - 100] }))!;
  const price = mergeStat(joined, frame(1, { checkpoint: 101, timestamp_ms: NOW + 100, windows: undefined }));
  const move = mergeStat(price, frame(1, { checkpoint: 102, timestamp_ms: NOW + 200,
    windows: { "24h": { change_bps: "400" } } } as Partial<CoinStatsFrame>));
  const rejoined = laneStat(stat({ t: NOW + 100, w: { "24h": ["320", 125] }, dv: ["320", true, 100, NOW - 100] }))!;
  for (const sample of [joined, price, move, rejoined]) {
    assert.equal(liveFigures(row, { window: "24h", stat: sample, nowMs: NOW + 200 }).volume.text, "$65");
  }
  const fresh = mergeStat(move, frame(1, { checkpoint: 103, timestamp_ms: NOW + 300,
    windows: { "24h": { change_bps: "450", volume_usd: "75" } } }));
  assert.equal(liveFigures(row, { window: "24h", stat: fresh, nowMs: NOW + 300 }).volume.text, "$75");
});

test("lane numbers: the read's (k 0) are not live stats; the newest checkpoint wins across lanes", () => {
  assert.equal(laneStat(stat({ k: 0 })), null);
  assert.deepEqual(laneStat(stat()), { checkpoint: 100, atMs: NOW, lifecycle: "live", marketCapUsd: "9000.00", capUndated: true, changeBps: 350, holders: 12, holdersAtMs: null, progressBps: 2_500, windows: { "1h": { volumeUsd: "40.00", changeBps: 120, atMs: NOW } } });
  const stats = laneStats({ new: view([laneCoin(1, 0, { s: stat({ k: 5, m: "1.00" }) })]), graduating: view([laneCoin(1, 0, { s: stat({ k: 9, m: "2.00" }) })]) });
  assert.equal(stats.get(statKey(`${ID(1)}::c::C`))?.marketCapUsd, "2.00");
});

test("lane numbers: trade counts are dated when counted, not when the stat last moved, and the dev wallet rides along", () => {
  const live = laneStat(stat({ t: NOW, n: { "5m": [3, 1] }, nt: NOW - 90_000, dw: [1_250, true] }))!;
  assert.deepEqual(live.tapeTrades, { "5m": { buys: 3, sells: 1, atMs: NOW - 90_000 } });
  assert.deepEqual(live.dev, { bps: 1_250, sold: true });
});

test("opening curve counts reach Launches before its first price and expire on their own clock", () => {
  const count = stat({ k: 0, n: { "24h": [0, 0] }, nt: NOW });
  const row = { ...coin(1), last_trade_ms: null, holders: 7, holders_as_of_ms: null, holder_observation: undefined, activity: { ...coin(1).activity, window: "24h" as const, to_ms: NOW, bought: [], sold: [], committed: [] } };
  const entry = laneStats({ new: view([laneCoin(1, 0, { s: count })]) }).get(statKey(row.coin_type));
  assert.ok(entry);
  assert.deepEqual([entry.checkpoint, entry.atMs, entry.marketCapUsd, entry.windows], [0, 0, null, {}]);
  const figures = (nowMs: number) => liveFigures(row, { window: "24h", stat: entry, nowMs });
  assert.equal(figures(NOW).holders, 7, "the opening count does not date an unrelated holder value");
  assert.deepEqual(figures(NOW).tapeTrades, { buys: 0, sells: 0, atMs: NOW });
  assert.equal(figures(NOW + 60_000).tapeTrades, undefined);
  assert.equal(laneStat({ ...count, nt: undefined }), null);
  assert.equal(laneStat({ ...count, n: undefined }), null);
  assert.deepEqual(laneStat({ ...count, ht: NOW })?.tapeTrades?.["24h"], figures(NOW).tapeTrades);
});

test("a shared curve keeps its newest dated counts independently of which lane has a price", () => {
  const price = view([laneCoin(1, 0, { s: stat({ k: 7, h: null, n: { "24h": [1, 0] }, nt: NOW - 1 }) })]);
  const counted = view([laneCoin(1, 0, { s: stat({ k: 0, n: { "24h": [2, 0] }, nt: NOW }) })]);
  for (const views of [{ new: price, graduating: counted }, { new: counted, graduating: price }]) {
    const row = laneStats(views).get(statKey(coin(1).coin_type));
    assert.equal(row?.holders, null);
    assert.deepEqual([row?.checkpoint, row?.tapeTrades?.["24h"]], [7, { buys: 2, sells: 0, atMs: NOW }]);
  }
});

test("a coin shared between lanes keeps its own latest holder and volume observations", () => {
  const old = stat({ k: 5, t: NOW, m: "1.00", h: 12, ht: NOW, hs: 4, dv: ["3", true, 5, NOW] });
  const next = stat({ k: 9, t: NOW + 100, m: "2.00", h: null });
  const stats = laneStats({ new: view([laneCoin(1, 0, { s: next })]), graduating: view([laneCoin(1, 0, { s: old })]) });
  const value = stats.get(statKey(`${ID(1)}::c::C`));
  assert.equal(value?.marketCapUsd, "2.00");
  assert.deepEqual([value?.holders, value?.holdersAtMs, value?.holdersSinceCheckpoint, value?.dayVolume], [12, NOW, 4, { usd: "3", complete: true, checkpoint: 5, atMs: NOW }]);
});

test("a quiet lane can update holders and volume before receiving any live price", () => {
  const row = {
    ...coin(1, {
      market_cap_usd: "90.00", price_as_of_ms: NOW - 2_000,
      holder_baseline_5m: { holders: 6, holders_at_start: 6, as_of_ms: NOW - 2_000, market_checkpoint: 98, valid_until_ms: NOW + 60_000 },
    }),
    activity: { ...coin(1).activity, window: "24h" as const, to_ms: NOW - 2_000 },
  };
  const found = laneStats({ new: view([laneCoin(1, 0, { s: stat({ k: 0, h: 7, ht: NOW, hk: 100, dv: ["12.34", true, 100, NOW] }) })]) });
  const figures = liveFigures(row, { window: "24h", stat: found.get(statKey(row.coin_type)) });
  assert.deepEqual([figures.marketCapUsd, figures.asOfMs, figures.holders, figures.holderChange?.count, figures.volume.usd], ["90.00", NOW - 2_000, 7, 1, "12.34"]);
});

test("without HTTP a launch keeps indexed volume and holder change through a price-only tick and a pool fallback", () => {
  const observed = stat({ k: 15, t: NOW, h: 43, ht: NOW, hk: 15, hb: [43, 40, 15, NOW, NOW + 60_000], dv: ["23", true, 15, NOW] });
  const advanced = stat({ k: 16, t: NOW + 1_000, m: "10000.00", h: null, w: {} });
  const views = { new: view([laneCoin(1, 0, { s: advanced })]), graduating: view([laneCoin(1, 0, { s: observed })]) };
  const [row] = laneBoard({ new: [], graduating: [], graduated: [] }, views, "24h").new;
  assert.ok(row);
  const key = statKey(row.coin_type);
  const lanes = laneStats(views);
  const olderPool = mergeStat(undefined, frame(1, {
    checkpoint: 14, timestamp_ms: NOW - 1_000, holders: 42, volume_24h: { usd: "22", usd_complete: true },
  }));
  const newerPool = mergeStat(undefined, frame(1, {
    checkpoint: 17, timestamp_ms: NOW + 2_000, market: { market_cap_usd: "11000.00" }, holders: undefined,
  }));
  const holderOnly = mergeStat(newerPool, frame(1, {
    checkpoint: 18, timestamp_ms: NOW + 3_000, market: undefined, windows: undefined, holders: 44,
  }));
  assert.equal(holderOnly.atMs, newerPool.atMs);
  assert.deepEqual(holderOnly.windows, newerPool.windows);
  for (const [merged, cap] of [
    [lanes, "10000.00"],
    [withLegacyPoolMetrics(lanes, new Map([[key, olderPool]]), true), "10000.00"],
    [withLegacyPoolMetrics(lanes, new Map([[key, newerPool]]), true), "11000.00"],
  ] as const) {
    const figures = liveFigures(row, { window: "24h", stat: merged.get(key) });
    assert.deepEqual([figures.marketCapUsd, figures.holders, figures.holderChange?.count, figures.volume.usd], [cap, 43, 3, "23"]);
  }
  const combined = withLegacyPoolMetrics(lanes, new Map([[key, holderOnly]]), true);
  const figures = liveFigures(row, { window: "24h", stat: combined.get(key) });
  assert.deepEqual([figures.marketCapUsd, figures.holders, figures.holderChange?.count, figures.volume.usd], ["11000.00", 44, 4, "23"]);
});

test("a dated lane snapshot never supplies prices to another lane's stream", () => {
  const row = coin(1, { market_cap_usd: "100.00", price_as_of_ms: NOW - 1_000 });
  const snapshot = laneCoin(1, 0, { s: stat({ k: 0, t: NOW - 2_000, m: "90.00", h: 7, ht: NOW, hk: 110 }) });
  const stream = laneCoin(1, 0, { s: stat({ k: 111, m: null, c: null, h: null, p: null, w: {} }) });
  for (const [first, second] of [[snapshot, stream], [stream, snapshot]] as const) {
    const found = laneStats({ new: view([first]), graduating: view([second]) }).get(statKey(row.coin_type));
    const figures = liveFigures(row, { window: "24h", stat: found });
    assert.deepEqual([found?.marketCapUsd, found?.progressBps, found?.windows, figures.marketCapUsd, found?.holders], [null, null, {}, "100.00", 7]);
  }
});

test("the first indexed count without holder history supersedes the count without comparing it to old history", () => {
  const row = coin(1, {
    name: "Coin 1", venue: "blast_curve", decimals: 9, quote: { type: CREATE_SUI_QUOTE_TYPE, symbol: "SUI", decimals: 9 },
    holder_baseline_5m: { holders: 6, holders_at_start: 6, as_of_ms: NOW - 2_000, market_checkpoint: 98, valid_until_ms: NOW + 60_000 },
  });
  const snapshot = homeLaneCoinOf({
    ...row, holder_baseline_5m: undefined, holder_observation: { holders: 11, market_checkpoint: 100, as_of_ms: NOW },
  }, 0, "24h", NOW);
  const figures = liveFigures(row, { window: "24h", stat: laneStat(snapshot.s) ?? undefined });
  assert.equal(figures.holders, 11);
  assert.equal(figures.holderChange, undefined);
});

test("legacy lanes use committed pool observations for holders and volume while keeping newer lane prices", () => {
  const row = {
    ...coin(1, {
      price_usd: null, market_cap_usd: "90.00", change_24h_bps: null, price_as_of_ms: NOW - 2_000,
      holder_baseline_5m: { holders: 6, holders_at_start: 6, as_of_ms: NOW - 2_000, market_checkpoint: 98, valid_until_ms: NOW + 60_000 },
      dex_volume: { usd: "10.00", usd_complete: true },
    }),
    activity: { ...coin(1).activity, window: "24h" as const, to_ms: NOW - 2_000 },
  };
  const key = statKey(row.coin_type);
  const lanes = laneStats({ new: view([laneCoin(1, 0, { s: stat({ k: 101, m: "110.00", h: 12 }) })]) });
  const onlyLane = liveFigures(row, { window: "24h", stat: lanes.get(key) });
  assert.equal(onlyLane.holders, 6, "an undated lane total cannot overwrite a committed count");
  const pool = mergeStat(undefined, frame(1, {
    timestamp_ms: NOW - 1_000, holders: 7, volume_24h: { usd: "12.34", usd_complete: true },
  }));
  const previous = { ...pool, holdersAtMs: NOW - 2_000, dev: { bps: 500, sold: true } };
  const transferred = { ...pool, dev: { bps: null, sold: null } };
  for (const [lane, fallback] of [[previous, transferred], [transferred, previous]] as const) {
    const latest = withLegacyPoolMetrics(new Map([[key, lane]]), new Map([[key, fallback]]));
    assert.deepEqual(latest.get(key)?.dev, transferred.dev, "the newer holder observation clears the prior Dev sale");
  }
  const merged = withLegacyPoolMetrics(lanes, new Map([[key, pool]]));
  const result = liveFigures(row, { window: "24h", stat: merged.get(key) });
  assert.equal(result.marketCapUsd, "110.00");
  assert.equal(result.holders, 7);
  assert.equal(result.holderChange?.count, 1);
  assert.equal(result.volume.usd, "12.34");
  const reset = mergeStat(pool, frame(1, { holders: undefined, holders_unavailable: true }));
  const unavailable = withLegacyPoolMetrics(lanes, new Map([[key, reset]]));
  assert.equal(liveFigures(row, { window: "24h", stat: unavailable.get(key) }).holders, null);

  const seeded = withLegacyPoolMetrics(new Map(), new Map([[key, { ...pool, lifecycle: "migrated", progressBps: 10_000 }]]));
  assert.deepEqual(liveBoard({ new: [row], graduating: [], graduated: [] }, [], seeded, NOW).new, [row]);
  const seededFigures = liveFigures(row, { window: "24h", stat: seeded.get(key) });
  assert.equal(seededFigures.marketCapUsd, row.market_cap_usd);
  assert.equal(seededFigures.asOfMs, row.price_as_of_ms);
  assert.equal(seededFigures.holders, 7);
});

test("a newer pool price does not make older curve progress outrank indexed progress", () => {
  const row = coin(1, { price_as_of_ms: NOW + 500, progress_bps: 5_000 });
  const lanes = laneStats({ new: view([laneCoin(1, 0, { s: stat({ p: 0 }) })]) });
  const olderProgress = mergeStat(undefined, frame(1, { checkpoint: 99, timestamp_ms: NOW - 1_000, progress_bps: 100 }));
  const pool = mergeStat(olderProgress, frame(1, { checkpoint: 102, timestamp_ms: NOW + 1_000, progress_bps: undefined }));
  const merged = withLegacyPoolMetrics(lanes, new Map([[statKey(row.coin_type), pool]]), true);

  assert.deepEqual(liveBoard({ new: [], graduating: [row], graduated: [] }, [], merged, NOW).graduating, [row]);
});

test("arrivals: a migration is announced; a change in fill is silent", () => {
  const live = { lifecycle: "live", progressBps: 3_900 };
  assert.equal(statArrival(live, { lifecycle: "live", progressBps: 4_000 }), null);
  assert.equal(statArrival({ lifecycle: "live", progressBps: 4_100 }, { lifecycle: "live", progressBps: 4_500 }), null);
  assert.equal(statArrival(live, { lifecycle: "live", progressBps: 3_950 }), null);
  assert.equal(statArrival({ lifecycle: "migration_ready", progressBps: 10_000 }, { lifecycle: "migrated", progressBps: 10_000 }), "graduated");
  assert.equal(statArrival({ lifecycle: "migrated", progressBps: 10_000 }, { lifecycle: "migrated", progressBps: 10_000 }), null);
});

test("a presale's lane row takes the lane's raise, moves New to Bonding by its fill, and leaves both once migrated", () => {
  const sale = { start_ms: NOW - 5_000, end_ms: NOW + 3_600_000, raise_target: "100", raised: "10", participants: 1 };
  const row = coin(9, { presale_id: ID(5), launch_id: null, lifecycle: "open", curve: null, pool_key: null, progress_bps: 1_000, price_as_of_ms: null, sale });
  const lane = (raised: string, p: number, over: Partial<HomeLaneCoin> = {}) => laneCoin(9, 0, {
    coin: row.coin_type, sale: ID(5), pool: null, cl: null, x: "open", born: sale.start_ms, r: [raised, "100", 4, sale.start_ms, sale.end_ms], s: stat({ k: 0, l: null, p }), ...over,
  });
  const shown = (views: Parameters<typeof laneBoard>[1], read: Parameters<typeof laneBoard>[0] = { new: [row], graduating: [], graduated: [] }) =>
    liveBoard(laneBoard(read, views, "24h"), [], new Map(), NOW);

  const early = shown({ new: view([lane("30", 3_000)]), graduating: view([]) });
  assert.deepEqual([early.new[0]?.sale?.raised, early.new[0]?.sale?.participants, early.new[0]?.progress_bps], ["30", 4, 3_000]);
  assert.equal(shown({ new: view([lane("5", 500)]) }).new[0]?.sale?.raised, "10", "an older lane never takes a raise back");
  const later = shown({ new: view([]), graduating: view([lane("60", 6_000)]) });
  assert.deepEqual([later.new.length, later.graduating[0]?.sale?.raised], [0, "60"]);
  const only = shown({ new: view([]), graduating: view([lane("60", 6_000)]) }, { new: [], graduating: [], graduated: [] });
  assert.deepEqual([only.graduating[0]?.sale, only.graduating[0]?.launched_ms], [{ ...sale, raised: "60", participants: 4 }, null], "a sale the read lacks shows its raise and no age");
  const migrated = { ...row, lifecycle: "migrated", pool_key: `cetus:${ID(3)}` } as AppHomeCoin;
  const done = shown({ graduating: view([lane("100", 10_000)]) }, { new: [], graduating: [row], graduated: [migrated] });
  assert.deepEqual([done.graduating.length, done.graduated.map((each) => each.lifecycle)], [0, ["migrated"]]);
});

test("New starts with an open presale nobody has backed yet, and a paid coin never takes its first place", () => {
  const sale = { start_ms: NOW - 5_000, end_ms: NOW + 60_000, raise_target: "100", raised: "0", participants: 0 };
  const presale = coin(99, { presale_id: ID(5), launch_id: null, lifecycle: "open", curve: null, pool_key: null, progress_bps: 0, price_as_of_ms: null, sale });
  const launches = Array.from({ length: 21 }, (_, n) => coin(n + 1, { progress_bps: 1_000 }));
  const rows = liveBoard({ new: [presale], graduating: [], graduated: [] }, launches, new Map(), NOW).new;
  assert.deepEqual([rows.length, rows[0]?.presale_id], [20, ID(5)]);
  const paid = seatPaidCoins({ new: rows, graduating: [], graduated: [] }, paidCoins([launches[4]!, launches[5]!], new Map(), NOW), () => true).lanes.new!;
  assert.deepEqual(paid.slice(0, 3).map((row) => row.coin_type), [presale, launches[4]!, launches[5]!].map((row) => row.coin_type));
});

test("of four open presales the three fullest lead New and the fourth goes by fill; paid coins stand between the first and the others", () => {
  const presale = (n: number, fill: number) => coin(n, { presale_id: ID(n), launch_id: null, lifecycle: "open", curve: null, pool_key: null, progress_bps: fill * 100, price_as_of_ms: null,
    sale: { start_ms: NOW - 5_000, end_ms: NOW + 60_000, raise_target: "100", raised: String(fill), participants: 1 } });
  const [least, most, second, third] = [presale(96, 1), presale(97, 30), presale(98, 5), presale(99, 2)];
  const [fullest, ...launches] = Array.from({ length: 21 }, (_, n) => coin(n + 1, { progress_bps: n === 0 ? 4_000 : 1_000 }));
  const rows = liveBoard({ new: [least, most, second, third], graduating: [], graduated: [] }, [fullest!, ...launches], new Map(), NOW).new;
  const types = (shown: readonly AppHomeCoin[]) => shown.map((row) => row.coin_type);
  assert.deepEqual([rows.length, types(rows.slice(0, 4)), rows.at(-1)?.coin_type], [20, types([most, second, third, fullest!]), least.coin_type]);

  const boosted = launches.slice(0, 4);
  const paid = seatPaidCoins({ new: rows, graduating: [], graduated: [] }, paidCoins(boosted, new Map(), NOW), () => true).lanes.new!;
  assert.deepEqual(types(paid.slice(0, 8)), types([most, ...boosted, second, third, fullest!]));
});

test("a presale's furthest raise wins between a filtered read and the live lanes, and a missed target leaves on the clock", () => {
  const sale = { start_ms: NOW - 5_000, end_ms: NOW + 60_000, raise_target: "100", raised: "45", participants: 1 };
  const at = (raised: string, over: Partial<AppHomeCoin> = {}) => coin(9, {
    presale_id: ID(5), launch_id: null, lifecycle: "open", curve: null, pool_key: null, progress_bps: Number(raised) * 100, price_as_of_ms: null, sale: { ...sale, raised }, ...over,
  });
  // The live lane's row is timed and the read's is not, so only the raise can tell which is newer.
  const live = { ...at("45"), progressAtMs: NOW } as AppHomeCoin;
  const lanes = exclusiveLanes({ new: [live], graduating: [at("65")], graduated: [] });
  assert.deepEqual([lanes.new, lanes.graduating?.map((row) => row.sale?.raised)], [[], ["65"]]);
  assert.deepEqual(liveBoard({ new: [live], graduating: [at("65")], graduated: [] }, [], new Map(), NOW).graduating.map((row) => row.sale?.raised), ["65"]);

  const funded = at("100", { lifecycle: "funded" });
  const filtered = { new: [], graduating: [at("65")], graduated: [] };
  const later = (columns: Parameters<typeof withLiveRaises>[0]) => liveBoard(columns, [], new Map(), sale.end_ms + 1, { graduating: { verified: 1 } }).graduating.map((row) => row.sale?.raised);
  assert.deepEqual([later(filtered), later(withLiveRaises(filtered, { new: [], graduating: [funded], graduated: [] }))], [[], ["100"]], "a filtered answer from before the sale filled keeps its row");
  const trading = at("100", { lifecycle: "migrated" });
  assert.deepEqual(withLiveRaises({ ...filtered, graduating: [funded] }, { new: [], graduating: [], graduated: [trading] }).graduating, [], "a sale that trades by now leaves a filtered Bonding");
  const links = { x: "https://x.com/a", website: null, telegram: null };
  const [kept] = withLiveRaises({ new: [], graduating: [at("100", { lifecycle: "funded", links })], graduated: [] }, { new: [], graduating: [at("100")], graduated: [] }).graduating;
  assert.deepEqual([kept?.lifecycle, kept?.links], ["funded", links], "a live row behind it takes nothing from it");

  const board = (row: AppHomeCoin, nowMs: number) => liveBoard({ new: row.progress_bps! < 5_000 ? [row] : [], graduating: row.progress_bps! < 5_000 ? [] : [row], graduated: [] }, [], new Map(), nowMs);
  assert.deepEqual([board(at("45"), sale.end_ms - 1).new.length, board(at("45"), sale.end_ms).new.length], [1, 0]);
  assert.equal(board(at("100"), sale.end_ms + 1).graduating.length, 1, "a reached target waits for its pool");
  assert.equal(board(at("100", { lifecycle: "funded" }), sale.end_ms + 1).graduating.length, 1);
});

test("lane board: each lane in the window's order, the read's full row when it has one, else the lane's", () => {
  const read = { new: [coin(1, { price_as_of_ms: NOW })], graduating: [coin(3)], graduated: [] };
  const board = laneBoard(read, { new: view([laneCoin(1, 0), laneCoin(2, 1, { q: { t: "0x2::x::X", s: "X", d: 6 }, sale: ID(5), x: "open", cl: null, r: ["1", "10", 1, NOW, NOW] })]) }, "6h");
  assert.deepEqual(board.new.map((row) => row.symbol), ["C2", "C1"], "6h order");
  assert.equal(board.new[1], read.new[0], "the read's own row");
  assert.equal(board.new[0].quote.symbol, "X");
  assert.equal(board.new[0].presale_id, ID(5));
  assert.equal(board.graduating, read.graduating, "a lane the tab does not follow keeps the read's column");
  const row = laneRowOf(laneCoin(4, 0, { pool: `blast_curve:${ID(77)}`, s: stat({ k: 0, m: "5.00", w: { "1h": ["7.00", null] } }) }), "1h")!;
  assert.equal(row.launch_id, ID(77), "the curve's launch from its pool");
  assert.equal(row.quote.symbol, "SUI");
  assert.equal(row.market_cap_usd, "5.00");
  assert.equal(row.volume_usd, "7.00");
  assert.equal(row.known_deployer, false);
  assert.equal(row.hot, undefined, "a lane coin without a flame wears none until the read decides");
  assert.equal(row.last_trade_ms, null);
  const known = laneRowOf(laneCoin(4, 0, { kd: 1, s: stat({ k: 0, a: NOW - 5 }) }), "1h")!;
  assert.equal(known.known_deployer, true, "the read's known deployer rides the lane, so the filter keeps it");
  assert.equal(known.last_trade_ms, NOW - 5, "and its last trade, for the traded-within filter");
  assert.equal(laneRowOf(laneCoin(4, 0, { s: stat() }), "1h")!.price_as_of_ms, null, "a streamed stat is newer than the row");
  assert.equal(laneRowOf(laneCoin(4, 0, { q: 99 }), "1h"), null, "a quote this build does not know waits for the read");
  assert.equal(laneRowOf(laneCoin(4, 0, { sale: ID(5), x: "open", cl: null }), "1h"), null, "a raising presale without its raise waits for the read");
  const allowlisted = (al?: 0 | 1) => laneRowOf(laneCoin(4, 0, { sale: ID(5), x: "open", cl: null, r: ["1", "2", 1, NOW - 1, NOW + 1], ...(al === undefined ? {} : { al }) }), "1h")!.allowlisted;
  assert.deepEqual([allowlisted(1), allowlisted(0), allowlisted()], [true, false, undefined], "a sale says so at once, where the server does");
});

test("lane board: a coin the read left out for its slur does not come back from the lane, and the boosted coin keeps place 2", () => {
  const read = { new: [], graduating: [], graduated: [graduate(1), graduate(3), graduate(5)] };
  const pushed = view([1, 2, 3, 4, 5].map((n, i) => laneCoin(n, i, { cl: "migrated", x: "migrated", pool: `cetus:${ID(n)}`, ...(n === 2 && { name: "Mysten Fags" }), ...(n === 4 && { sym: "FAGS" }) })));
  const board = liveBoard(laneBoard(read, { graduated: pushed }, "24h"), [], new Map(), NOW);
  assert.deepEqual(board.graduated.map((row) => row.symbol), ["C1", "C3", "C5"]);
  const { lanes } = seatPaidCoins(board, paidCoins([graduate(5)], new Map(), NOW), () => true);
  assert.deepEqual(lanes.graduated?.map((row) => row.symbol), ["C1", "C5", "C3"]);
});

test("lane board: a coin only the lane knows shows the day's volume the lane names", () => {
  const read = laneCoin(4, 0, { s: stat({ k: 0, w: { "24h": ["125.00", null] } }) });
  const row = laneRowOf(read, "24h")!;
  const shown = liveFigures(row, { window: "24h", nowMs: NOW, stat: laneStat(read.s) ?? undefined }).volume;
  assert.equal(shown.usd, "125.00");
  assert.equal(shown.text, "$125");
  const quiet = laneCoin(5, 0, { s: stat({ k: 0, w: { "24h": ["0.00", null] } }) });
  assert.equal(liveFigures(laneRowOf(quiet, "24h")!, { window: "24h", nowMs: NOW }).volume.text, null, "no trades, no figure");
});

test("lane board: the lane's flame wins over the read's, and a lane without one keeps the read's", () => {
  const read = coin(1, { hot: false });
  const lit = laneBoard({ new: [read], graduating: [], graduated: [] }, { new: view([laneCoin(1, 0, { f: 1 })]) }, "1h");
  assert.equal(lit.new[0]!.hot, true);
  assert.equal(laneRowOf(laneCoin(4, 0, { f: 0 }), "1h")!.hot, false);
  const kept = laneBoard({ new: [coin(1, { hot: true })], graduating: [], graduated: [] }, { new: view([laneCoin(1, 0)]) }, "1h");
  assert.equal(kept.new[0]!.hot, true);
});

test("lane board: the lane's newer trade time reaches a read row, even under streamed numbers, so Traded keeps it", () => {
  const read = coin(1, { price_as_of_ms: NOW, last_trade_ms: NOW - 3 * 3_600_000 });
  const lane = laneCoin(1, 0, { s: stat({ k: 100, t: NOW - 1_000, a: NOW - 60_000 }) });
  const board = laneBoard({ new: [], graduating: [read], graduated: [] }, { graduating: view([lane]) }, "1h");
  assert.equal(board.graduating[0]!.last_trade_ms, NOW - 60_000);
  assert.equal(board.graduating[0]!.price_as_of_ms, NOW, "the price stays the read's");
});

test("lane board: a read row takes the lane's newer unstreamed numbers, never older ones", () => {
  const older = coin(1, { price_as_of_ms: NOW - 10_000, market_cap_usd: "1.00", holders: 3, volume_usd: "2.00", hot: true });
  const fresh = laneCoin(1, 0, { s: stat({ k: 0, t: NOW, m: "8.00", h: 9, w: { "1h": ["6.00", 10] } }) });
  const [row] = laneBoard({ new: [older], graduating: [], graduated: [] }, { new: view([fresh]) }, "1h").new;
  assert.deepEqual([row!.market_cap_usd, row!.holders, row!.volume_usd, row!.price_as_of_ms], ["8.00", 3, "6.00", NOW - 10_000], "the lane carries no price: its time stays the read's");
  assert.equal(row!.hot, true, "and the server's `hot` survives the lane's figures: the flame is not a streamed field");
  const withoutHolders = { ...older, holders: null, holders_as_of_ms: null };
  const supplemental = laneBoard({ new: [withoutHolders], graduating: [], graduated: [] }, { new: view([fresh]) }, "1h").new[0]!;
  assert.equal(supplemental.holders, 9);
  assert.equal(supplemental.holders_as_of_ms, null);
  const newer = coin(1, { price_as_of_ms: NOW + 1, market_cap_usd: "1.00" });
  assert.equal(laneBoard({ new: [newer], graduating: [], graduated: [] }, { new: view([fresh]) }, "1h").new[0], newer);
});

test("lane board keeps indexed metadata when the curve is ready on the same pool", () => {
  const links = { x: null, telegram: null, website: "https://example.com" };
  const indexed = coin(1, { price_as_of_ms: NOW, links, known_deployer: true });
  const ready = laneCoin(1, 0, {
    cl: "migration_ready", s: stat({ k: 0, t: NOW - 1_000, l: "migration_ready", p: 10_000 }),
  });
  const read = { new: [indexed], graduating: [indexed], graduated: [] };
  const board = liveBoard(laneBoard(read, { graduating: view([ready]) }, "24h"), [], new Map(), NOW);
  assert.deepEqual(board.new, []);
  const [shown] = board.graduating;
  assert.equal(shown?.curve?.lifecycle, "migration_ready");
  assert.equal(shown?.progress_bps, 10_000);
  assert.deepEqual(shown?.links, links);
  assert.equal(shown?.known_deployer, true);
});

test("lane board retains the DEX identity when HTTP and the socket see migration at different times", () => {
  const curve = coin(1);
  const dex = coin(1, { curve: null, lifecycle: "migrated", pool_key: "cetus:0x1", venue: "cetus" });
  const migrated = laneCoin(1, 0, { pool: "cetus:0x1", cl: null, venue: "cetus", x: "migrated", s: stat({ l: "migrated", p: 10_000 }) });
  const earlySocket = laneBoard({ new: [curve], graduating: [curve], graduated: [] },
    { graduated: view([migrated]) }, "24h");
  const earlyHttp = laneBoard({ new: [], graduating: [], graduated: [dex] },
    { new: view([laneCoin(1, 0)]), graduating: view([laneCoin(1, 0)]), graduated: view([]) }, "24h");
  for (const membership of [earlySocket, earlyHttp]) {
    const board = liveBoard(membership, [], new Map(), NOW);
    assert.deepEqual(board.new, []);
    assert.deepEqual(board.graduating, []);
    assert.equal(board.graduated[0]?.lifecycle, "migrated");
    assert.equal(board.graduated[0]?.venue, "cetus");
    assert.equal(board.graduated[0]?.pool_key, "cetus:0x1");
  }
});

test("coin_stats merge: newest checkpoint wins, holders and lifecycle never go back", () => {
  const first = mergeStat(undefined, frame(1));
  assert.deepEqual(first, { checkpoint: 100, atMs: NOW, lifecycle: "live", marketCapUsd: "9000.00", changeBps: 350, holders: 12, holdersAtMs: NOW, holdersCheckpoint: 100, progressBps: 2_500, progressAtMs: NOW, windows: { "1h": { volumeUsd: "40.00", changeBps: 120, atMs: NOW } } });
  assert.equal(mergeStat(first, frame(1, { windows: { "1h": { buys: 1, sells: 0 } } })).tradedSinceMs, NOW - 3_600_000, "a count proves a trade, a curve's volume alone does not");
  assert.equal(mergeStat(first, frame(1, { checkpoint: 99, holders: 1 })), first, "an older frame is ignored");
  const next = mergeStat(first, frame(1, { checkpoint: 101, timestamp_ms: NOW + 1_000, holders: null, windows: undefined }));
  assert.equal(next.holders, 12, "a frame without holders keeps the last count");
  assert.equal(next.holdersAtMs, first.holdersAtMs);
  assert.equal(next.holdersCheckpoint, first.holdersCheckpoint);
  assert.deepEqual(next.windows, first.windows, "a missing flow cannot clear or re-date its last sample");
  const migrated = { ...first, lifecycle: "migrated" };
  assert.equal(mergeStat(migrated, frame(1, { checkpoint: 102, lifecycle: "live" })).lifecycle, "migrated");
});

test("an explicit holder reset clears the pool count until a fresh snapshot publishes", () => {
  const first = mergeStat(undefined, frame(1, { holders_since_checkpoint: 75 }));
  const reset = mergeStat(first, frame(1, { checkpoint: 101, holders: null, holders_unavailable: true }));
  assert.deepEqual([reset.holders, reset.holdersAtMs, reset.holdersCheckpoint], [null, NOW, 101]);
  const newer = mergeStat(reset, frame(1, { checkpoint: 102, holders: 0, holders_since_checkpoint: 102 }));
  assert.deepEqual([newer.holders, newer.holdersCheckpoint, newer.holdersSinceCheckpoint], [0, 102, 102]);
});

test("curve lifecycle frames step live → ready → migrated", () => {
  const ready = advanceLifecycle(undefined, "live", 5, NOW);
  assert.equal(ready.lifecycle, "migration_ready");
  assert.equal(ready.progressBps, 10_000);
  assert.equal(advanceLifecycle(ready, "live", 6, NOW).lifecycle, "migrated");
  assert.equal(advanceLifecycle(undefined, "migration_ready", 6, NOW).lifecycle, "migrated");
});

test("progress updates independently of price and reaches 100% on a ready curve", () => {
  const indexed = coin(1, { price_as_of_ms: NOW, market_cap_usd: "100.00" });
  const pool = mergeStat(undefined, frame(1, { timestamp_ms: NOW - 1_000 }));
  const fill = mergeStat(pool, frame(1, { checkpoint: 101, timestamp_ms: NOW + 1_000, market: undefined, progress_bps: 7_000 }));
  const key = indexed.coin_type;
  const lane = stats([[1, live({ atMs: NOW, marketCapUsd: "100.00" })]]);
  const combined = withLegacyPoolMetrics(lane, new Map([[key, fill]]), true).get(key);
  assert.equal(liveFigures(indexed, { stat: combined }).progressBps, 7_000);
  assert.equal(liveFigures(indexed, { stat: combined }).marketCapUsd, "100.00");
  const ready = advanceLifecycle(pool, "live", 101, NOW + 2_000);
  assert.equal(ready.atMs, pool.atMs);
  assert.equal(liveFigures(indexed, { stat: ready }).progressBps, 10_000);
});

test("a New launch from the stream: a live curve with known progress with a real quote and a ticker", () => {
  const row: DiscoveryRow = {
    launchId: ID(7), coinType: `${ID(8)}::m::M`, quoteType: CREATE_SUI_QUOTE_TYPE, lifecycle: "live", name: "Moon", symbol: "MOON", iconUrl: null,
    createdAtMs: NOW, graduatedAtMs: null, quoteRemaining: "5", quoteDecimals: 9, progressBps: 100, partner: null,
  } as DiscoveryRow;
  const launch = launchRowOf(row, "1h", NOW)!;
  assert.equal(launch.pool_key, `blast_curve:${ID(7)}`);
  assert.equal(launch.quote.symbol, "SUI");
  assert.equal(launch.launched_ms, NOW);
  const postQuantum = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";
  assert.equal(launchRowOf({ ...row, postQuantum }, "1h", NOW)?.post_quantum, postQuantum);
  assert.equal(launch.post_quantum, undefined);
  assert.equal(launchRowOf({ ...row, quoteType: CREATE_TEST_SUI_QUOTE_TYPE }, "1h", NOW), null);
  assert.equal(launchRowOf({ ...row, progressBps: 4_000 }, "1h", NOW)?.progress_bps, 4_000);
  assert.equal(launchRowOf({ ...row, progressBps: null }, "1h", NOW), null);
  assert.equal(launchRowOf({ ...row, symbol: null }, "1h", NOW), null);
  assert.equal(launchRowOf({ ...row, symbol: "FAGS" }, "1h", NOW), null, "a slur is no row");
  assert.equal(launchRowOf({ ...row, lifecycle: "opening_round" } as DiscoveryRow, "1h", NOW), null);
});

test("streamed pools: the rows in view, at most 24, one per pool", () => {
  const lane = (from: number) => Array.from({ length: 20 }, (_, i) => coin(from + i));
  const board = { new: lane(0), graduating: lane(100), graduated: lane(200) };
  const all = new Set([...board.new, ...board.graduating, ...board.graduated].map((row) => statKey(row.coin_type)));
  const selected = viewedPools(board, all);
  assert.equal(selected.length, 24);
  for (const rows of Object.values(board)) {
    assert.ok(rows.slice(0, 7).every((row) => selected.includes(row.pool_key!)), "a tall window keeps every lane subscribed");
  }
  const seen = new Set(board.graduating.slice(5, 9).map((row) => statKey(row.coin_type)));
  assert.deepEqual(viewedPools(board, seen), board.graduating.slice(5, 9).map((row) => row.pool_key).toSorted());
  assert.deepEqual(viewedPools(board, new Set()), []);
  const old = coin(1, { pool_key: undefined });
  assert.deepEqual(viewedPools({ new: [old], graduating: [], graduated: [] }, new Set([statKey(old.coin_type)])), [`blast_curve:${ID(1001)}`], "an older server's row streams from its curve");
});

test("stream health follows the socket and the stream's freshness, not one pool", () => {
  assert.equal(streamHealth(["live", "unavailable", "live"]), "live", "one pool the relay cannot serve is no reconnect");
  assert.equal(streamHealth(["live", "stale", "recovering"]), "stale", "the relay is up but its indexer stopped");
  assert.equal(streamHealth(["reconnecting", "reconnecting"]), "down");
  assert.equal(streamHealth(["unavailable", "unavailable"]), "down", "a refused set refuses every pool");
  assert.equal(streamHealth(["connecting", "recovering"]), "live", "joining is not a drop");
  assert.equal(streamHealth([]), "live");
});

test("a pool fence alone cannot publish a price, even on a healthy socket", () => {
  const first = frame(1);
  const key = first.pool_key;
  const feed = trackPoolFeed([key]);
  assert.equal(feed.fence(key, 100).ready, false);
  assert.equal(feed.pool(key, "live").ready, false);
  feed.observe(frame(1, { market: undefined }));
  feed.observe(frame(1, { market: { change_24h_bps: "45" } }));
  assert.equal(feed.publish().ready, false, "counters and change alone do not price a row");
  feed.observe(first);
  assert.equal(feed.pool(key, "live").ready, false, "the new price has not rendered yet");
  const batch = feed.publish();
  assert.ok(batch.ready && batch.livePools.has(key));
  assert.equal(feed.fence(key, 102, true).ready, false);
  feed.observe(first);
  assert.equal(feed.publish().ready, false, "a missing price cannot use an older replay");
  feed.observe(frame(1, { checkpoint: 102 }));
  assert.equal(feed.publish().ready, true);
  assert.equal(batch.livePools.has(key), true, "published snapshots stay immutable");
  assert.equal(trackPoolFeed([key]).pool(key, "live").ready, false, "a new subscription starts empty");
});

test("an interrupted pool discards both pending and published observations", () => {
  const one = frame(1);
  const two = frame(2);
  const feed = trackPoolFeed([one.pool_key, two.pool_key]);
  feed.pool(one.pool_key, "live");
  feed.observe(one);
  assert.equal(feed.publish().ready, false, "the second pool has not reported its state");
  for (const state of ["connecting", "recovering", "paused", "stale", "reconnecting"] as const) {
    feed.pool(two.pool_key, "live");
    feed.observe(two);
    assert.equal(feed.pool(two.pool_key, state).ready, false);
    assert.equal(feed.pool(two.pool_key, "live").ready, false);
    assert.equal(feed.publish().ready, false, "a tick queued before the drop cannot restore the price");
    feed.observe(two);
    assert.equal(feed.publish().ready, true);
  }
  assert.equal(feed.pool(two.pool_key, "unavailable").ready, true, "one refused pool is nonblocking");
  assert.equal(feed.pool(one.pool_key, "unavailable").ready, false, "no live pool has recovered");
});

test("a full subscription budget limits coverage without interrupting admitted pools", () => {
  const one = frame(1);
  const two = frame(2);
  const feed = trackPoolFeed([one.pool_key, two.pool_key]);
  feed.pool(one.pool_key, "live");
  feed.pool(two.pool_key, "over_budget");
  feed.observe(one);
  const partial = feed.publish();
  assert.deepEqual([...partial.livePools], [one.pool_key]);
  assert.ok(partial.ready && partial.limited && partial.health === "live");
  assert.equal(feed.pool(two.pool_key, "live").ready, false, "a freed slot still needs a price");
  feed.observe(two);
  const full = feed.publish();
  assert.ok(full.ready && !full.limited);
  feed.pool(one.pool_key, "over_budget");
  const none = feed.pool(two.pool_key, "over_budget");
  assert.ok(none.limited && !none.ready);
});

test("lane arrivals: new launches and fresh graduations", () => {
  const before = view([laneCoin(1, 0, { born: 100 })]);
  const launch = laneCoin(2, 1, { born: 200 });
  const old = laneCoin(3, 2, { born: 50 });
  assert.deepEqual(laneArrivals("new", before, view([...before.coins.values(), launch, old], 2), 100, NOW), [{ key: statKey(launch.coin), column: "new" }]);
  const fresh = laneCoin(4, 0, { g: NOW - 1_000 });
  const stale = laneCoin(5, 1, { g: NOW - GRADUATED_ARRIVAL_MS });
  assert.deepEqual(laneArrivals("graduated", view([]), view([fresh, stale]), 0, NOW), [{ key: statKey(fresh.coin), column: "graduated" }]);
  const crossing = laneCoin(6, 0, { s: stat({ k: 1, p: 3_900 }) });
  const crossed = { ...crossing, s: stat({ k: 2, p: 4_100 }) };
  assert.deepEqual(laneArrivals("new", view([crossing]), view([crossed]), 0, NOW), []);
  const migrated = { ...crossing, s: stat({ k: 3, p: 10_000, l: "migrated" }) };
  assert.deepEqual(laneArrivals("new", view([crossing]), view([migrated]), 0, NOW), [{ key: statKey(crossing.coin), column: "graduated" }]);
  assert.deepEqual(laneArrivals("graduating", view([crossing]), view([crossed]), 0, NOW), []);
});

test("live board: one row moves both ways at 50%, even with stale duplicates and launch hints", () => {
  const x = coin(2, { symbol: "X69", progress_bps: 4_999, launched_ms: NOW - 30 * 86_400_000 });
  const bot = coin(3, { symbol: "BOT", progress_bps: 6_000 });
  const read = { new: [coin(1, { launched_ms: NOW }), x, bot], graduating: [bot, bot], graduated: [] };
  const columns = (progressBps: number) => liveBoard(read, [coin(2)], stats([[2, live({ progressBps })]]), NOW);
  const bought = columns(5_000);
  assert.deepEqual(bought.new.map((row) => row.symbol), ["C1"]);
  assert.deepEqual(bought.graduating, [bot, x]);
  const sold = liveBoard(bought, [], stats([[2, live({ progressBps: 4_999 })]]), NOW);
  assert.deepEqual(sold.new.map((row) => row.symbol), ["X69", "C1"]);
  assert.deepEqual(sold.graduating, [bot]);
  assert.deepEqual(columns(7_000).graduating, [x, bot]);
});

test("live New uses the current fill before truncation even for the oldest row", () => {
  const rows = Array.from({ length: 20 }, (_, i) => coin(i + 1, { launched_ms: NOW - i }));
  const old = coin(21, { launched_ms: NOW - 30 * 86_400_000, progress_bps: 100 });
  const read = { new: [...rows, old], graduating: [], graduated: [] };
  const board = liveBoard(read, [], stats([[21, live({ progressBps: 4_800 })]]), NOW);
  assert.deepEqual(board.new, [old, ...rows.slice(0, 19)]);
});

test("a sell from Bonding cannot displace a matching coin from a full filtered New page", () => {
  const rows = Array.from({ length: 20 }, (_, i) => coin(i + 1, { launched_ms: i }));
  const read = { new: rows, graduating: [coin(21, { launched_ms: 21, progress_bps: 5_000 })], graduated: [] };
  const board = liveBoard(read, [], stats([[21, live({ progressBps: 4_999 })]]), NOW, { new: { verified: 1 } });
  assert.deepEqual(board.new, rows.toReversed());
  assert.deepEqual(board.graduating, []);
});

test("a New filtered to verified coins keeps the coin that only our list verifies", () => {
  const listed = coin(1, { coin_type: listedType("OLDIE"), verified_team: undefined, progress_bps: 5_100 });
  const read = { new: [], graduating: [listed, coin(2, { progress_bps: 5_100 })], graduated: [] };
  const sold = stats([[2, live({ progressBps: 4_900 })]]).set(statKey(listed.coin_type), live({ progressBps: 4_900 }));
  assert.deepEqual(liveBoard(read, [], sold, NOW, { new: { verified: 1 } }).new, [listed]);
});

test("a verified coin that a sell moves from Bonding stays in a New filtered to verified coins", () => {
  const verified = coin(1, { verified_team: true, known_deployer: true, progress_bps: 5_100 });
  const read = { new: [], graduating: [verified, coin(2, { progress_bps: 5_100 })], graduated: [] };
  const sold = stats([[1, live({ progressBps: 4_900 })], [2, live({ progressBps: 4_900 })]]);
  assert.deepEqual(liveBoard(read, [], sold, NOW, { new: { verified: 1 } }).new, [verified]);
  assert.deepEqual(liveBoard(read, [], sold, NOW, { new: { verified: 1, progress_bps: 4_950 } }).new, []);

  // An API that still splits the lanes at 40% answers a New market cap floor with this coin in Bonding.
  const [over, under] = ["18000.00", "900.00"].map((cap, i) => coin(i + 3, { progress_bps: 4_474, market_cap_usd: cap }));
  assert.deepEqual(liveBoard({ new: [], graduating: [over!, under!], graduated: [] }, [], new Map(), NOW, { new: { min_cap: 5_000 } }).new, [over]);
});

test("a newer lane sell beats a stale filtered Bonding row without redating its price", () => {
  const old = coin(1, { price_as_of_ms: NOW - 1_000, progress_bps: 5_100 });
  const read = { new: [], graduating: [old], graduated: [] };
  const views = { new: view([laneCoin(1, 0, { s: stat({ k: 0, t: NOW, p: 4_900 }) })]), graduating: view([]) };
  const board = liveBoard(laneBoard(read, views, "24h"), [], stats([[1, live({ atMs: NOW - 500, progressBps: 5_100 })]]), NOW);
  const result = exclusiveLanes({ ...board, graduating: read.graduating });
  assert.equal(result.new?.[0]?.price_as_of_ms, NOW - 1_000);
  assert.equal(result.new?.[0]?.progress_bps, 4_900);
  assert.deepEqual(result.graduating, []);
});

test("filtered and live lanes: normalized coin identity is unique and a pending column stays pending", () => {
  const a = coin(1);
  const alias = coin(1, { coin_type: "0x1::c::C" });
  const b = coin(2, { symbol: a.symbol });
  const dex = coin(3, { lifecycle: "migrated", curve: null });
  assert.deepEqual(exclusiveLanes({ new: [a, b, coin(3)], graduating: [alias, coin(3)], graduated: [dex] }),
    { new: [b], graduating: [alias], graduated: [dex] });
  const sold = coin(1, { price_as_of_ms: NOW });
  assert.deepEqual(exclusiveLanes({ new: [sold], graduating: [alias], graduated: [] }),
    { new: [sold], graduating: [], graduated: [] });
  assert.deepEqual(exclusiveLanes({ new: null, graduating: [a], graduated: null }),
    { new: null, graduating: [a], graduated: null });
});

test("retained lane prices follow the same pool without promoting an HTTP curve to a DEX", () => {
  const read = { new: [coin(1), coin(2)], graduating: [], graduated: [] };
  const migrated = stat({ l: "migrated", h: 44, m: "17000.00", p: 10_000 });
  const retained = laneStats({ graduated: view([
    laneCoin(1, 0, { s: migrated, pool: `cetus:${ID(7)}` }),
    laneCoin(2, 1, { s: migrated }),
  ]) }, read);
  assert.equal(retained.has(statKey(coin(1).coin_type)), false);
  assert.equal(retained.get(statKey(coin(2).coin_type))?.holders, 44);
  assert.equal(retained.get(statKey(coin(2).coin_type))?.marketCapUsd, "17000.00");
  const board = liveBoard(read, [], retained, NOW);
  assert.deepEqual(board.graduated, []);
  assert.deepEqual(board.new.map(rowPool), [read.new[0]!.pool_key], "only the matching curve closed");
});

test("retained closure bars trading even when the previous HTTP board still offers the curve", () => {
  const curve = coin(2, { venue: "blast_curve", tradable: true, decimals: 9, name: "Coin" });
  const read = { new: [curve], graduating: [curve], graduated: [] };
  for (const event of [
    laneCoin(2, 0, { cl: "migration_ready", s: stat({ k: 0, h: null }) }),
    laneCoin(2, 0, { s: stat({ l: "migration_ready", p: 10_000 }) }),
    laneCoin(2, 0, { s: stat({ l: "migrated", p: 10_000 }) }),
  ]) {
    const retained = laneStats({ graduating: view([event]) }, read);
    const board = liveBoard(read, [], retained, NOW);
    const row = board.graduating[0]!;
    assert.equal(rowBuy(row, { amount: "1", pay: "sui", slippageBps: 100 }, NOW, true, null), null);
    assert.deepEqual(board.new, []);
    assert.deepEqual(board.graduated, []);
    assert.equal(rowPool(row), curve.pool_key);
  }
});

test("a retained fallback can close the curve but only a confirmed DEX row can enable Swap", () => {
  const curve = coin(2, { venue: "blast_curve", tradable: true, decimals: 9, name: "Coin" });
  const read = { new: [curve], graduating: [curve], graduated: [] };
  const buy = (row: AppHomeCoin) => rowBuy(row, { amount: "1", pay: "sui", slippageBps: 100 }, NOW, true, null);
  const event = (lifecycle: string) => withLegacyPoolMetrics(new Map(), stats([[2, live({ lifecycle, progressBps: 10_000 })]]), true);
  assert.equal(buy(curve)?.route, "curve");
  const ready = liveBoard(read, [], event("migration_ready"), NOW).graduating[0]!;
  assert.equal(buy(ready), null);
  assert.equal(rowPool(ready), curve.pool_key, "keep listening for the migration");
  const moved = event("migrated");
  const waiting = liveBoard(read, [], moved, NOW).graduated[0]!;
  assert.equal(rowPool(waiting), null, "never subscribe to the retired curve as the swap pool");
  assert.equal(buy(waiting), null);
  const confirmed = { ...curve, venue: "cetus", curve: null, lifecycle: "migrated", pool_key: `cetus:${ID(7)}` } as AppHomeCoin;
  const joined = liveBoard({ ...read, graduated: [confirmed] }, [], moved, NOW);
  assert.deepEqual(joined.graduated, [confirmed]);
  assert.equal(buy(joined.graduated[0]!)?.route, "swap");
});

test("live board: migration-ready stays in Bonding and migration removes both copies", () => {
  const pending = coin(2);
  const migrated = coin(4, { pool_key: "cetus:0x1", lifecycle: "migrated", curve: null });
  const read = { new: [coin(1), pending], graduating: [pending, coin(3, { progress_bps: 5_000 })], graduated: [migrated] };
  const ready = liveBoard(read, [], stats([[2, live({ lifecycle: "migration_ready", progressBps: 10_000 })]]), NOW);
  assert.deepEqual(ready.new.map((row) => row.symbol), ["C1"]);
  assert.deepEqual(ready.graduating.map((row) => row.symbol), ["C2", "C3"]);
  const board = liveBoard(read, [], stats([[2, live({ lifecycle: "migrated", progressBps: 10_000 })]]), NOW);
  assert.deepEqual(board.new.map((row) => row.symbol), ["C1"]);
  assert.deepEqual(board.graduating.map((row) => row.symbol), ["C3"]);
  assert.deepEqual(board.graduated.map((row) => row.symbol), ["C2", "C4"]);
  assert.equal(board.graduated[0]?.lifecycle, "migrated");
  assert.equal(board.graduated[0]?.curve?.lifecycle, "migrated");
  const joined = liveBoard({ ...read, graduated: [migrated, coin(2, { lifecycle: "migrated", curve: null })] }, [], new Map(), NOW);
  assert.deepEqual(joined.new.map((row) => row.symbol), ["C1"]);
  assert.deepEqual(joined.graduating.map((row) => row.symbol), ["C3"]);
  assert.deepEqual(joined.graduated.map((row) => row.symbol), ["C4", "C2"]);
});

test("live board: New breaks equal progress by launch time and drops expired fallback rows", () => {
  const indexed = coin(1, { launched_ms: NOW - 1_000 });
  const fallback = coin(2, { launched_ms: NOW - 2_000 });
  const expired = coin(3, { launched_ms: NOW - HOME_NEW_SPAN_MS });
  const board = liveBoard({ new: [indexed], graduating: [], graduated: [] }, [fallback, expired], new Map(), NOW);
  assert.deepEqual(board.new, [indexed, fallback]);
});

test("live board: an older zero cannot remove a coin with newer positive progress", () => {
  const row = coin(1, { progress_bps: 5_900, price_as_of_ms: NOW });
  const read = { new: [row], graduating: [row], graduated: [] };
  const old = stats([[1, live({ progressBps: 0, atMs: NOW - 1_000 })]]);
  const next = stats([[1, live({ progressBps: 0, atMs: NOW + 1_000 })]]);
  assert.deepEqual(liveBoard(read, [], old, NOW).graduating, [row]);
  assert.deepEqual(liveBoard(read, [], next, NOW).graduating, []);
});

test("live board: the launch order keeps the committed metadata and holder baseline when HTTP catches up", () => {
  const snapshot = { holders: 15, holders_at_start: 10, market_checkpoint: 50, as_of_ms: NOW, valid_until_ms: NOW + 1000 };
  const read = { new: [coin(1, { hot: true, holder_baseline_5m: snapshot }), coin(2, { hot: false })], graduating: [], graduated: [] };
  const board = liveBoard(read, [coin(1), coin(2), coin(9)], new Map(), NOW);
  assert.deepEqual(board.new.map((row) => [row.symbol, row.hot]), [["C1", true], ["C2", false], ["C9", undefined]]);
  assert.deepEqual(board.new[0]?.holder_baseline_5m, snapshot);
});

test("the glow: only a visible arrival, never a filtered-out coin or rank churn", () => {
  const shown = { new: [coin(1)], graduating: [coin(1), coin(2)], graduated: [] };
  const key = (n: number) => statKey(`${ID(n)}::c::C`);
  const visible = visibleArrivals([{ key: key(1), column: "new" }, { key: key(5), column: "new" }, { key: key(2), column: "graduated" }], shown);
  assert.deepEqual([...visible], [["new", new Set([key(1)])]], "only the New copy of coin 1 glows");
  assert.equal(visibleArrivals([], shown).size, 0, "a reorder brings no arrival, so nothing glows");
});

test("trail: one point per step, positive caps only, newest 60", () => {
  let trail = extendTrail(undefined, NOW, "1000");
  assert.deepEqual(trail, [[NOW, 1000]]);
  assert.equal(extendTrail(trail, NOW + TRAIL_STEP_MS - 1, "1100"), trail, "under a step: same trail");
  assert.equal(extendTrail(trail, NOW + TRAIL_STEP_MS, null), trail);
  trail = extendTrail(trail, NOW + TRAIL_STEP_MS, "1100");
  assert.equal(trail?.length, 2);
  for (let i = 2; i < 70; i += 1) trail = extendTrail(trail, NOW + i * TRAIL_STEP_MS, String(1000 + i));
  assert.equal(trail?.length, 60);
});

test("lane health: the socket down, the relay lagging, else live", () => {
  assert.equal(laneHealth("reconnecting"), "down");
  assert.equal(laneHealth("stale"), "stale");
  assert.equal(laneHealth("unavailable"), "live", "a relay without lanes: Home streams pools instead");
  assert.equal(laneHealth("recovering"), "live", "joining is not a transport drop");
  assert.equal(laneHealth(null), "live");
});

test("a change past the bps range reads as unknown, not a huge number", () => {
  const huge = "99999999999999999999";
  const merged = mergeStat(undefined, frame(1, { market: { market_cap_usd: "9000.00", change_24h_bps: huge }, windows: { "1h": { volume_usd: "40.00", change_bps: huge } } }));
  assert.equal(merged.changeBps, null);
  assert.deepEqual(merged.windows, { "1h": { volumeUsd: "40.00", changeBps: null, atMs: NOW } });
});

test("a lane's rolling window: hints' deadline rolls it; a read-owned one (wu 0) is as given, with no deadline", () => {
  const timed = laneStat(stat({ w: { "1h": ["40.00", 120], "5m": ["25.00", 30] }, wu: { "5m": NOW + 120_000 } }))!;
  assert.deepEqual(timed.windows["5m"], { volumeUsd: "25.00", changeBps: 30, atMs: NOW, untilMs: NOW + 120_000, rolled: true });
  const read = laneStat(stat({ w: { "1h": ["40.00", 120], "5m": ["25.00", 30] }, wu: { "5m": 0 } }))!;
  assert.deepEqual(read.windows["5m"], { volumeUsd: "25.00", changeBps: 30, atMs: NOW }, "no deadline, not rolled: the read's own figure");
  const emptied = laneStat(stat({ w: { "1h": ["40.00", 120], "1m": ["0", null] } }))!;
  assert.deepEqual(emptied.windows["1m"], { volumeUsd: "0", changeBps: null, atMs: NOW, rolled: true }, "a 0 its buckets emptied is exact");
});

test("a newer frame that does not know a move or a window clears the older one, on the row too", () => {
  const known = mergeStat(undefined, frame(1, { market: { market_cap_usd: "9000.00", change_24h_bps: "5000" }, windows: { "5m": { volume_usd: "7.00", trades: 1, change_bps: "2000" }, "6h": { volume_usd: "9.00", trades: 2, change_bps: "10" }, "24h": { volume_usd: "40.00", trades: 3, change_bps: "-2500" } } } as Partial<CoinStatsFrame>));
  assert.deepEqual([known.changeBps, known.windows["24h"]!.changeBps], [-2_500, -2_500], "the window's own move, not the market's of an earlier start");
  const lost = mergeStat(known, frame(2, { market: { market_cap_usd: "9000.00", change_24h_bps: "5000" }, windows: { "5m": { volume_usd: null, trades: 2, change_bps: null }, "6h": null, "24h": { volume_usd: null, trades: 4, change_bps: null } } } as Partial<CoinStatsFrame>));
  assert.deepEqual([lost.changeBps, lost.windows["6h"], lost.windows["5m"]!.changeBps, lost.windows["24h"]!.volumeUsd], [null, { volumeUsd: null, changeBps: null, atMs: NOW, withdrawn: true }, null, null]);
  const row = { ...laneRowOf(laneCoin(3, 0), "24h")!, change_24h_bps: 5_000, price_as_of_ms: NOW - 60_000 };
  assert.equal(liveFigures(row, { window: "24h", stat: lost }).changeBps, null, "nor does the read's older move come back");
  assert.equal(liveFigures(row, { window: "24h", stat: known }).changeBps, -2_500);
});

test("a window the stream takes back takes its move, counts and net along, and no older read answers for it", () => {
  const known = mergeStat(undefined, frame(1, { windows: { "24h": { volume_usd: "17.00", trades: 2, buys: 1, sells: 1, buy_usd: "10", sell_usd: "7", change_bps: "-2500" } } } as Partial<CoinStatsFrame>));
  const read = { ...laneRowOf(laneCoin(3, 0), "24h")!, change_24h_bps: 5_000, price_as_of_ms: NOW - 60_000, trader_stats: { top10_bps: null, dev: null, net_usd: "99.00", net_as_of_ms: NOW - 60_000 } } as unknown as AppHomeCoin;
  assert.deepEqual([known.tapeTrades?.["24h"]?.buys, liveFigures(read, { window: "24h", stat: known }).health?.netUsd], [1, 3]);
  for (const windows of [{ "24h": null }, null]) {
    const lost = mergeStat(known, frame(2, { windows } as Partial<CoinStatsFrame>));
    const { changeBps, health } = liveFigures(read, { window: "24h", stat: lost });
    assert.deepEqual([changeBps, health?.netUsd ?? null, lost.tapeTrades?.["24h"]], [null, null, undefined]);
    const newer = { ...read, trader_stats: { ...read.trader_stats, net_as_of_ms: NOW + 1_000 } } as AppHomeCoin;
    assert.equal(liveFigures(newer, { window: "24h", stat: lost }).health?.netUsd, 99, "a read made since does");
  }
  const outside = mergeStat(undefined, frame(1, { market: undefined, windows: null } as Partial<CoinStatsFrame>));
  assert.equal(liveFigures(read, { window: "24h", stat: outside }).changeBps, 5_000, "a coin the stream never had windows for keeps the read's");
});

test("a market cap the stream takes back leaves the row without one until a newer figure", () => {
  const row = { ...laneRowOf(laneCoin(3, 0), "24h")!, market_cap_usd: "80.00", price_usd: "0.01", price_as_of_ms: NOW - 60_000 };
  const cap = (stat: LiveStat) => liveFigures(row, { window: "24h", stat }).marketCapUsd;
  const market = (market_cap_usd: string | null) => ({ market: { market_cap_usd, change_24h_bps: null } }) as Partial<CoinStatsFrame>;
  const lost = mergeStat(mergeStat(undefined, frame(1, market("81.00"))), frame(2, market(null)));
  assert.equal(cap(lost), null);
  assert.equal(cap(mergeStat(lost, frame(3, { market: undefined }))), null, "a frame that says nothing of it changes nothing");
  assert.equal(cap(mergeStat(lost, frame(3, market("82.00")))), "82.00");
  assert.equal(cap(mergeStat(undefined, frame(1, market(null)))), "80.00", "never known to the stream: the read's");
});

test("the clock's minute replaces neither the last 60 s nor its trades, also when it is empty", () => {
  const rolling = mergeStat(undefined, frame(1, { windows: { "1m": { volume_usd: "17.00", change_bps: "10", trades: 2, buys: 1, sells: 1, buy_usd: "10", sell_usd: "7", slices: [
    { slice_ms: NOW - 40_000, trades: 1, buys: 1, sells: 0, volume_usd: "10" }, { slice_ms: NOW - 10_000, trades: 1, buys: 0, sells: 1, volume_usd: "7" },
  ] } } } as Partial<CoinStatsFrame>));
  for (const minute of [{ volume_usd: "7", trades: 1, buys: 0, sells: 1, buy_usd: "0", sell_usd: "7" }, { volume_usd: "0", trades: 0, buys: 0, sells: 0, buy_usd: "0", sell_usd: "0" }]) {
    const next = mergeStat(rolling, frame(2, { windows: { "1m": { ...minute, change_bps: "25" } } } as Partial<CoinStatsFrame>));
    assert.deepEqual([next.windows["1m"]!.volumeUsd, next.windows["1m"]!.changeBps, next.tapeTrades?.["1m"]?.buys], ["17", 25, 1]);
    assert.equal(liveFigures(coin(1, { activity: { window: "1m", to_ms: NOW - 1_000 } }), { window: "1m", stat: next, nowMs: NOW }).health?.netUsd, 3);
  }
});

test("a coin's own frame hands its rolling windows their buckets, so the tab rolls them by the clock", () => {
  const live = mergeStat(undefined, frame(1, {
    windows: { "1h": { volume_usd: "40.00", change_bps: "120" }, "1m": { volume_usd: "7.00", change_bps: "10", trades: 2, slices: [
      { slice_ms: NOW - 50_000, trades: 1, volume_usd: "3.00" }, { slice_ms: NOW - 10_000, trades: 1, volume_usd: "4.00" },
    ] } },
  } as Partial<CoinStatsFrame>));
  const minute = live.windows["1m"]!;
  assert.deepEqual([minute.volumeUsd, minute.buckets, minute.rolled], ["7.00", [[NOW + 9_999, "3.00"], [NOW + 49_999, "4.00"]], true]);
  assert.equal(minute.untilMs, NOW + 49_999);
  // A newer block with only the price change keeps the roll, so a read's expired trades cannot come back.
  const changed = mergeStat(live, frame(2, { windows: { "1m": { change_bps: "25" } } } as Partial<CoinStatsFrame>)).windows["1m"]!;
  assert.deepEqual(changed, { ...minute, changeBps: 25, changeAtMs: frame(2, {}).timestamp_ms });
  // A bare total (an indexer without the lists) is a snapshot: no buckets, no deadline, no exact roll.
  const bare = mergeStat(undefined, frame(3, { windows: { "5m": { volume_usd: "9.00", change_bps: "5", trades: 3 } } } as Partial<CoinStatsFrame>)).windows["5m"]!;
  assert.deepEqual([bare.volumeUsd, bare.buckets, bare.untilMs, bare.rolled], ["9.00", undefined, undefined, undefined]);
});

test("one transaction's trader covers every part of it, on every list", () => {
  const groups = new Map();
  const list = new Map();
  const posts = new Map();
  const first = { cursor: "43:1:3:0", side: "buy", quoteKey: "sui", actor: "0xabc", physical: true } as const;
  const second = { cursor: "43:1:4:0", side: "buy", quoteKey: "sui", physical: true } as const;

  noteHomeTrade({ seen: list, groups }, "coin", first);
  assert.equal(noteHomeTrade({ seen: list, groups }, "coin", second).trader, "0xabc", "a later fill of one buy is the same trader's");
  assert.equal(noteHomeTrade({ seen: posts, groups }, "coin", second).trader, "0xabc", "and Posts, which keeps its own record, knows it too");
});

test("a trade the viewer's receipt claims stays theirs for every part of it", () => {
  const groups = new Map();
  const list = new Map();
  let asked = 0;
  const claimOwn = (tx: string) => tx === "43:1" && (asked += 1) === 1;
  const fill = { cursor: "43:1:3:0", side: "buy", quoteKey: "sui", physical: true, claimOwn } as const;
  const residual = { cursor: "43:1:4294967295:1", side: "buy", quoteKey: "sui", physical: false, claimOwn } as const;

  assert.equal(noteHomeTrade({ seen: list, groups }, "coin", fill).own, true, "the receipt claims the fill");
  assert.equal(noteHomeTrade({ seen: list, groups }, "coin", residual).own, true, "the residual of the viewer's own buy is theirs too");
  assert.equal(asked, 1, "the receipt answers for the whole transaction, so it is asked once");
});

test("motion accepts only fresh live changes after a baseline and consumes hidden or restored progress", async () => {
  const { laneMotion } = await import("./lane-motion.ts");
  const collect = laneMotion();
  const seed = laneCoin(11, 0, { born: NOW - 500 });
  const next = laneCoin(12, 1, { born: NOW - 25 });
  const base = view([seed]);
  const added = view([next, seed], 2);
  assert.deepEqual(collect("new", undefined, base, null, NOW), []);
  assert.deepEqual(collect("new", base, added, NOW - 100, NOW).map(e => e.cue), ["spawn"]);
  assert.deepEqual(collect("new", added, view([seed, next]), NOW - 100, NOW), []);
  assert.deepEqual(collect("new", base, added, NOW - 100, NOW), []);
  assert.deepEqual(laneMotion()("new", base, added, NOW, NOW), []);
  assert.deepEqual(laneMotion()("new", base, added, null, NOW), []);
  const sameCheckpoint = laneCoin(13, 2, { born: NOW - 25 });
  const pair = laneMotion()("new", base, view([next, sameCheckpoint, seed]), NOW - 100, NOW);
  assert.deepEqual(pair.map(item => item.cue), ["spawn", "spawn"]);
  const stage = (k: number, p: number, buys: number, l: HomeLaneStat["l"] = "live") =>
    view([{ ...seed, s: stat({ k, p, l, nt: NOW - 10 + k, n: { "24h": [buys, 0] } }) }]);
  const movement = laneMotion();
  const send = (a: HomeLaneView, b: HomeLaneView, since: number | null = NOW - 100) =>
    movement("new", a, b, since, NOW).map(e => [e.cue, e.threshold]);
  assert.deepEqual(send(stage(1, 0, 0), stage(2, 10, 1)), [["activation", undefined]]);
  assert.deepEqual(send(stage(1, 0, 0), stage(2, 0, 1)), [["activation", undefined]], "a buy below one basis point");
  const countOnly = (buys: number, nt: number) => view([{ ...seed, s: stat({ k: 1, t: NOW - 400, p: 0, nt, n: { "24h": [buys, 0] } }) }]);
  const zero = countOnly(0, NOW - 400);
  const first = countOnly(1, NOW - 20);
  assert.deepEqual(send(zero, first), [["activation", undefined]], "a fresh count with an unchanged curve");
  assert.deepEqual(send(first, first), [], "a duplicate count");
  assert.deepEqual(send(zero, first, null), [], "restored counts");
  assert.deepEqual(send(zero, countOnly(1, NOW - 200)), [], "a count from before the live session");
  assert.deepEqual(send(view([{ ...seed, s: stat({ k: 1, p: 0 }) }]), stage(2, 10, 1)), [], "unknown counts are not zero");
  assert.deepEqual(send(stage(1, 0, 0), stage(2, 10, 1), null), [], "a restored purchase stays quiet");
  assert.deepEqual(send(stage(2, 10, 1), stage(3, 5100, 2)), [["milestone", 5000]]);
  assert.deepEqual(send(stage(3, 4900, 2), stage(4, 5200, 3)), []);
  assert.deepEqual(send(stage(4, 5200, 3), stage(5, 9300, 4), null), []);
  assert.deepEqual(send(stage(5, 8800, 4), stage(6, 9400, 5)), []);
  assert.deepEqual(send(stage(6, 9400, 5), stage(7, 10000, 6, "migration_ready")), [["milestone", 10000]]);
  assert.deepEqual(send(stage(7, 10000, 6, "migration_ready"), stage(8, 10000, 6, "migrated")), [["graduation", undefined]]);
});

test("a fast Home return needs a new valid observation before resuming a recent public line", () => {
  const line = [[NOW - 30_000, 42]] as const;
  assert.equal(resumedTrail(line, NOW, "41", NOW), line);
  assert.equal(resumedTrail(line, NOW, "41", NOW + 1), undefined);
  assert.equal(resumedTrail(line, NOW - 30_001, "41", NOW), undefined);
  assert.equal(resumedTrail(line, NOW + 1, "41", NOW), undefined);
  for (const price of [null, "0", "NaN", "Infinity"]) assert.equal(resumedTrail(line, NOW, price, NOW), undefined);
  assert.equal(resumedTrail(undefined, NOW, "41", NOW), undefined);
});

test("figures are shared only for the same coin object and market snapshot", () => {
  const row = coin(1);
  let calls = 0;
  const project = (item: AppHomeCoin) => {
    calls += 1;
    return liveFigures(item, { window: "24h", nowMs: NOW });
  };
  const figures = memoizeFigures(project);
  assert.equal(figures(row), figures(row));
  assert.equal(calls, 1);
  figures({ ...row });
  memoizeFigures(project)(row);
  assert.equal(calls, 3);
});

test("Home and the coin page keep the same holder count and proof of a trade from the same frames", () => {
  const quiet = { holders: undefined, windows: undefined };
  const pool = { ...quiet, pool_key: `cetus:${ID(9)}` };
  const sequences: readonly (readonly Partial<CoinStatsFrame>[])[] = [
    [{ ...quiet, holders: 1 }, quiet],
    [{ ...quiet, health: { holders: 1 } as CoinStatsFrame["health"] }, quiet],
    [{ ...quiet, holders: 1 }, { ...quiet, holders_unavailable: true }],
    [{ ...pool, volume_24h: { usd: "9", usd_complete: true }, window_24h: { buys: 0, sells: 0, trades: 0 } }, pool],
    [{ ...pool, windows: { "24h": { trades: 1 } } }, pool],
    [{ ...pool, volume_5m: { usd: "3", usd_complete: true } }, pool],
  ];
  for (const sequence of sequences) {
    const frames = sequence.map((over, index) => frame(1, { checkpoint: 100 + index, timestamp_ms: NOW + index, ...over }));
    const home = frames.reduce<LiveStat | undefined>(mergeStat, undefined)!;
    const page = frames.map(liveCoinStats).reduce<LiveCoinStats | null>(newerStats, null)!;
    const { holders, holdersCheckpoint: checkpoint, holdersAtMs: atMs } = home;
    assert.deepEqual(page.holderRead ?? { holders: null, checkpoint: undefined, atMs: null }, { holders, checkpoint, atMs });
    assert.equal(page.tradedSinceMs, home.tradedSinceMs ?? 0);
    const [kept] = withLegacyPoolMetrics(new Map(), new Map([["coin", home]])).values();
    assert.deepEqual([kept?.holders ?? null, kept?.tradedSinceMs ?? 0], [page.holderRead?.holders ?? null, page.tradedSinceMs]);
  }
});
