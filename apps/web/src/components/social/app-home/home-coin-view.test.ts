import assert from "node:assert/strict";
import test from "node:test";

import { homeLaneCoinOf, mergeHomeLaneStat } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { countNoun, leadFigure, missingChange, rowLabel } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { coreCoin, installCoinCatalog, withSitePictures } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";

import { liveFigures } from "./app-home-model.ts";
import { laneStat } from "./app-home-live.ts";
import { trendingChange, trendingRow, windowMove } from "./desktop/trending-rows.ts";
import { changeView, hasBondingCurve, homeCoinView, laneStandouts, listStandouts, saleRaise, rankedHomeCoinView, rankedHomeColumn, rowStats, sameRow, sameWrittenRow, SPOKEN_WINDOW, standoutValues, trackedTrades, tradeSidesLabel, windowHasTrades, windowTrades } from "./home-coin-view.ts";
import { fastHolderGrowth } from "#web/components/blast-ui/blocks/home/holder-count-text.ts";
import { homeCoinKey } from "#web/components/social/coin-home/home-model.ts";
import { rowBuy } from "./phone-home-model.ts";

const NOW = 1_800_000_000_000;

test("Only a bonding coin needs a graduation payout read, even when its launch ID is missing", () => {
  const pool = { venue: "cetus", lifecycle: "live", launch_id: null, presale_id: null };
  assert.equal(hasBondingCurve(pool), false);
  const bonding = { ...pool, venue: "blast_curve", lifecycle: "migrated" };
  assert.equal(hasBondingCurve(bonding), true);
  const curve = { lifecycle: "migration_ready" as const, progress_bps: 10_000, quote_remaining: "0" };
  assert.equal(hasBondingCurve({ ...bonding, curve }), true);
  assert.equal(hasBondingCurve({ ...pool, curve }), false);
  assert.equal(hasBondingCurve({ ...bonding, curve: { ...curve, lifecycle: "migrated" } }), false);
});

function coin(key: string, over: Partial<Record<keyof AppHomeCoin, unknown>> = {}): AppHomeCoin {
  return {
    presale_id: null, coin_type: `0x${key}::c::C`, symbol: key.toUpperCase(), name: `${key} coin`, decimals: 9, icon_url: null,
    market_cap_usd: "20000.00", volume_usd: "0.00", holders: 20, holders_as_of_ms: NOW - 60_000,
    curve: { lifecycle: "live", progress_bps: 5_000, quote_remaining: "1" }, progress_bps: 5_000, known_deployer: false, launched_ms: NOW - 120_000, last_trade_ms: NOW - 60_000,
    price_usd: "0.00002", price_as_of_ms: NOW - 60_000, change_24h_bps: 180, spark: [], verified_team: false,
    links: { x: "https://x.com/a", website: null, telegram: "https://t.me/a" },
    live_inputs: { circulating_supply: "1000000000000000000" },
    // The window's own counts. A row that traded is the ordinary case; `events: 0` is the coin
    // whose dollar price only moved because SUI did.
    activity: { scope: "pool", window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, participants: 3, events: 7, buyers: 2, sellers: 1, backers: 0, claimers: 0, bought: [], sold: [], committed: [] },
    ...over,
  } as unknown as AppHomeCoin;
}

test("view: a bonding coin with a price but no cap yet shows price × live supply; links and change in the board's words", () => {
  const postQuantum = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";
  const unpriced = coin("a", { market_cap_usd: null, price_usd: "0.0000094", post_quantum: postQuantum });
  const view = homeCoinView(unpriced, liveFigures(unpriced), { column: "new", hot: true, nowMs: NOW });
  assert.equal(view.marketCap, "$9.4K", "1B supply × $0.0000094");
  assert.deepEqual(view.change, { text: "+1.8%", dir: "up", bps: 180 });
  assert.deepEqual(view.links, { x: "https://x.com/a", telegram: "https://t.me/a" }, "a missing link is dropped, website is `web`");
  assert.equal(view.age, "2m");
  assert.equal(view.progress, 50);
  assert.equal(view.address, unpriced.coin_type);
  assert.equal(view.postQuantum, postQuantum);
  const fresh = coin("b", { market_cap_usd: null, price_usd: null, change_24h_bps: null });
  const blank = homeCoinView(fresh, liveFigures(fresh), { column: "graduated", hot: false, nowMs: NOW });
  assert.equal(blank.marketCap, null, "no price, no cap: never a dash");
  assert.equal(blank.postQuantum, undefined);
  assert.equal(blank.change, null);
  assert.equal(blank.progress, null, "graduated has no curve");
  assert.deepEqual(changeView(0), { text: "0.0%", dir: "flat", bps: 0 }, "zero is neutral");
  assert.deepEqual(changeView(-600), { text: "−6.0%", dir: "down", bps: -600 });
  assert.deepEqual(changeView(-9), { text: "\u2212<0.1%", dir: "down", bps: -9 }, "a move under 0.1% keeps its direction");
  assert.deepEqual(changeView(4), { text: "+<0.1%", dir: "up", bps: 4 });
});

test("a coin with no market here leads with its price and its day's move, at any window, and no cap or trades", () => {
  const quiet = { scope: "pool", window: "1h", from_ms: NOW - 3_600_000, to_ms: NOW, participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [] };
  const day = { ...quiet, window: "24h", from_ms: NOW - 86_400_000 };
  const row = (activity: typeof quiet) => coin("5ui", {
    venue: "", lifecycle: "migrated", curve: null, progress_bps: null, market_cap_usd: null, holders: null, holders_as_of_ms: null, last_trade_ms: null, launched_ms: null,
    price_usd: "3.5", change_24h_bps: 250, live_inputs: { circulating_supply: null }, activity,
    mobile_market: { market_cap_usd: null, change_1h_bps: -120 },
  });
  const viewOf = (one: AppHomeCoin, live: Parameters<typeof liveFigures>[1]) => homeCoinView(one, liveFigures(one, live), { column: "graduated", hot: false, nowMs: NOW });
  for (const [activity, window, change] of [[quiet, "1h", "−1.2%"], [day, "1h", "−1.2%"], [quiet, "24h", "+2.5%"], [day, "24h", "+2.5%"]] as const) {
    const view = viewOf(row(activity), { window, nowMs: NOW });
    assert.deepEqual([view.marketCap, view.soloPrice, view.change?.text, view.age, view.holders], [null, "$3.5", change, null, null]);
    assert.equal(leadFigure(view)?.word, "price");
    assert.doesNotMatch(rowLabel(view, true), /market cap|No trades|yet/i);
  }
  for (const window of ["1h", "24h"] as const) {
    const live = { window, nowMs: NOW };
    assert.equal(viewOf(row(day), { ...live, price: { coin_type: row(day).coin_type, usd_price: "3.6", as_of_ms: NOW } }).soloPrice, "$3.6", "a live price moves it");
    // A lapsed price leaves the row a price-only one, so nothing speaks of a market cap.
    const lapsed = viewOf(row(day), { ...live, price: null });
    assert.deepEqual([lapsed.soloPrice, leadFigure(lapsed)], [null, null]);
    assert.match(rowLabel(lapsed, true), /No price for .* right now/);
    assert.doesNotMatch(rowLabel(lapsed, true), /market cap/i);
  }
  const listed = coin("a");
  assert.equal(homeCoinView(listed, liveFigures(listed), { column: "new", hot: false, nowMs: NOW }).soloPrice, undefined);
});

test("view: elapsed holder history expires even when the stream is quiet", () => {
  const row = coin("a", { holder_baseline_5m: {
    holders: 22, holders_at_start: 17, market_checkpoint: 50, as_of_ms: NOW, valid_until_ms: NOW + 1000,
  } });
  const figures = liveFigures(row);
  const view = (nowMs: number) => homeCoinView(row, figures, { column: "new", hot: false, nowMs });
  assert.equal(view(NOW).holderChange?.count, 5);
  assert.equal(view(NOW + 1000).holderChange, undefined);
  assert.equal(view(NOW + 1000).holders, 22);
});

test("view: the latest five-minute volume is dated, discloses a priced subtotal and expires", () => {
  const row = coin("a", {
    lifecycle: "live", venue: "blast_curve", tradable: true, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 },
    volume_5m: { usd: "14.25", usd_complete: false, market_checkpoint: 100, as_of_ms: NOW },
  });
  const figures = liveFigures(row);
  const stat = laneStat(homeLaneCoinOf(row, 0, "24h", NOW).s);
  assert.ok(stat);
  assert.deepEqual(stat.recentVolume, figures.recentVolume);
  const view = (nowMs: number) => homeCoinView(row, figures, { column: "new", hot: false, nowMs }).activity?.recentVolume;
  assert.equal(view(NOW)?.text, "$14", "no trailing +: the label says the coverage is partial");
  assert.match(view(NOW)?.label ?? "", /priced subtotal.*first full minute.*UTC/);
  assert.equal(view(NOW + 60_000), undefined);
  assert.equal(view(NOW - 60_000), undefined);
  assert.equal(liveFigures(row, { stat: {
    ...stat, recentVolume: { usd: "0", complete: true, checkpoint: 101, atMs: NOW + 100 },
  } }).recentVolume?.usd, "0", "a newer covered zero clears the old positive figure");
  assert.equal(liveFigures(row, { stat: {
    ...stat, recentVolume: { usd: "9", complete: true, checkpoint: 99, atMs: NOW - 100 },
  } }).recentVolume?.usd, "14.25", "an older frame cannot regress the indexed value");
});

test("view: on the 5m window the volume of five minutes shows once", () => {
  const row = coin("a", { volume_5m: { usd: "25", usd_complete: true, market_checkpoint: 100, as_of_ms: NOW } });
  const recent = (window: "5m" | "1h") => homeCoinView(row, liveFigures(row, { window, nowMs: NOW }), { column: "new", hot: false, nowMs: NOW }).activity?.recentVolume?.text;
  assert.deepEqual([recent("1h"), recent("5m")], ["$25", undefined]);
});

test("view: a complete five-minute count of nothing reads $0, and a curve coin keeps its trade count", () => {
  // The launch lifecycle reads "migrated" from the moment the coin exists on chain. Its curve is
  // still live, so the coin trades on Blast, not on a DEX: its tracked count and a measured zero show.
  const row = coin("a", {
    lifecycle: "migrated", venue: "blast_curve", tradable: false,
    curve: { lifecycle: "live", progress_bps: 431, quote_remaining: "4784284999998" },
    volume_5m: { usd: "0", usd_complete: true, market_checkpoint: 100, as_of_ms: NOW },
  });
  const view = homeCoinView(row, liveFigures(row), { column: "new", hot: false, nowMs: NOW });
  assert.equal(view.activity?.recentVolume?.text, "$0", "a covered zero is a reading, not a gap");
  assert.match(view.activity?.recentVolume?.label ?? "", /No volume from the first full minute in the five-minute window/);
  assert.equal(view.activity?.trades?.text, "7", "the read's tracked count fills the cell");

  // A partial zero stays unknown: the priced part of the window covers none of it.
  const partial = coin("b", { ...row, volume_5m: { usd: "0", usd_complete: false, market_checkpoint: 100, as_of_ms: NOW } });
  assert.equal(homeCoinView(partial, liveFigures(partial), { column: "new", hot: false, nowMs: NOW }).activity?.recentVolume, undefined);

  // A full curve waiting to migrate has no DEX pool either, so it keeps its count: the Graduating lane.
  const ready = coin("r", { ...row, curve: { lifecycle: "migration_ready", progress_bps: 10_000, quote_remaining: "0" } });
  assert.equal(homeCoinView(ready, liveFigures(ready), { column: "graduating", hot: false, nowMs: NOW }).activity?.trades?.text, "7");

  // Once the curve is behind it, the coin is a DEX market again and has no tracked fallback.
  const graduated = coin("c", { ...row, venue: "cetus", curve: null, pool_key: `cetus:0x${"d".repeat(64)}` });
  assert.equal(homeCoinView(graduated, liveFigures(graduated), { column: "graduated", hot: false, nowMs: NOW }).activity?.trades, undefined);
  const migratedCurve = coin("m", { ...row, venue: "cetus", curve: { lifecycle: "migrated", progress_bps: 10_000, quote_remaining: "0" } });
  assert.equal(homeCoinView(migratedCurve, liveFigures(migratedCurve), { column: "graduated", hot: false, nowMs: NOW }).activity?.trades, undefined);
});

test("view: a measured zero fills a card cell but never adds a line of its own", async () => {
  const { shownStats } = await import("#web/components/blast-ui/blocks/home/coin-stats.ts");
  const { coinStatsOf } = await import("./trader-stats.ts");
  const row = coin("a", {
    lifecycle: "migrated", venue: "blast_curve",
    curve: { lifecycle: "live", progress_bps: 431, quote_remaining: "1" },
    volume_5m: { usd: "0", usd_complete: true, market_checkpoint: 100, as_of_ms: NOW },
  });
  // The inline activity chip skips a zero five minutes; the card's own labelled cell still draws it.
  assert.equal(homeCoinView(row, liveFigures(row), { column: "new", hot: false, nowMs: NOW }).activity?.recentVolume?.zero, true);
  const zeroShares = coinStatsOf({}, { window: "24h", health: { devBps: 0, top10Bps: 0 } });
  assert.equal(zeroShares.dev?.text, "0%");
  assert.equal(zeroShares.top10?.text, "0%");
  assert.deepEqual(shownStats(zeroShares, ["top10", "dev"]), [], "a floored zero makes no list line");
});



test("view: a coin nobody traded shows no move, since only SUI moved its dollar market cap", () => {
  const still = (over: Record<string, unknown> = {}) => coin("c", { launched_ms: NOW - 9 * 86_400_000, last_trade_ms: null, activity: { scope: "pool", window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [] }, ...over });
  for (const bps of [180, -240, 9, 0]) {
    const drifted = still({ change_24h_bps: bps });
    const view = homeCoinView(drifted, liveFigures(drifted), { column: "new", hot: false, nowMs: NOW });
    assert.deepEqual([view.change, missingChange(view).note], [null, "No trades in the last 24 hours"]);
    assert.notEqual(view.marketCap, null, "its market cap stays");
  }
  // A trade since the read: live volume says so before the next board read does.
  const traded = still();
  const live = liveFigures(traded, { window: "24h", stat: {
    checkpoint: 100, atMs: NOW, lifecycle: "live", marketCapUsd: "21000.00", changeBps: 180,
    holders: null, holdersAtMs: null, progressBps: null, windows: { "24h": { volumeUsd: "120.00", changeBps: 180 } },
  } });
  assert.equal(live.liveTradeWindow, "24h");
  assert.deepEqual(homeCoinView(traded, live, { column: "new", hot: false, nowMs: NOW }).change, { text: "+1.8%", dir: "up", bps: 180 });
});

test("a trade that left the hour takes its move with it, and no coin is pink for its quote's move", () => {
  const row = coin("hour", { last_trade_ms: NOW - 2 * 3_600_000, price_as_of_ms: NOW - 2 * 3_600_000, live_inputs: { open_1h_usd: "0.0000196", baselines_until_ms: NOW + 60_000 } });
  const flow = (atMs: number) => ({ window: "1h" as const, nowMs: NOW, stat: {
    checkpoint: 9, atMs, lifecycle: null, marketCapUsd: null, changeBps: null, holders: null, holdersAtMs: null, progressBps: null, windows: { "1h": { volumeUsd: null, changeBps: 3_000, changeAtMs: atMs } },
  } });
  const change = (atMs: number) => homeCoinView(row, liveFigures(row, flow(atMs)), { column: "new", hot: false, nowMs: NOW }).change;
  assert.equal(change(NOW - 3_700_000), null, "the stream measured the trade; the read since did not");
  assert.equal(change(NOW + 1), null, "nor a stream newer than the read: a trade it measured can have left too");
  const day = coin("day", { venue: "blast_curve", activity: { ...row.activity, events: 0, buyers: 0, sellers: 0 }, last_trade_ms: NOW - 86_700_000, price_as_of_ms: NOW - 900_000, change_24h_bps: 200 });
  const kept = { ...flow(NOW - 600_000).stat, changeBps: 3_000, windows: { "24h": { volumeUsd: null, changeBps: 3_000 } } };
  assert.equal(homeCoinView(day, liveFigures(day, { window: "24h", nowMs: NOW, stat: kept }), { column: "new", hot: false, nowMs: NOW }).change, null);
  const lane = [row, coin("low"), coin("mid"), coin("top")];
  const figures = lane.map((each, index) => ({ ...liveFigures(each, { window: "1h", nowMs: NOW }), changeWindow: "1h" as const, changeBps: [9_000, 100, 1_000, 2_000][index]! }));
  assert.deepEqual(laneStandouts(lane, figures).map(({ change: pink }) => Boolean(pink)), [false, false, false, true]);
});

test("only coins with the same ticker in one list ask a card for their names", () => {
  const lane = [coin("CAT"), coin("dog"), coin("cat")];
  assert.deepEqual(laneStandouts(lane, lane.map((row) => liveFigures(row))).map(({ sharesTicker }) => sharesTicker), [true, undefined, true]);
});

test("the price chart adds the latest price after its history and ignores an older tick", () => {
  const row = coin("a", { price_as_of_ms: NOW - 2_000, spark: [
    [NOW - 5_000, "0.000018"], [NOW - 4_000, "0.000019"], [NOW - 3_000, "0.000017"], [NOW - 2_000, "0.00002"],
  ] });
  const ctx = { column: "new", hot: false, nowMs: NOW } as const;
  const read = homeCoinView(row, liveFigures(row), ctx);
  const tick = { coin_type: row.coin_type, usd_price: "0.000022", as_of_ms: NOW };
  const updated = homeCoinView(row, liveFigures(row, { price: tick }), ctx);
  assert.deepEqual(updated.spark, [...read.spark!, 0.000022]);
  assert.equal(updated.sparkPeriod, "24h");
  assert.ok(read.sparkSeries);
  assert.equal(updated.sparkSeries, read.sparkSeries);
  assert.deepEqual(homeCoinView(row, liveFigures(row, { price: { ...tick, as_of_ms: NOW - 3_000 } }), ctx).spark, read.spark);
});

test("a coin nobody traded for a day keeps the last line seen, level since, without a move; its first trade brings the day back", () => {
  const inputs = { circulating_supply: "1000000000000000000", open_24h_usd: "0.000025", open_24h_until_ms: NOW + 60_000, baselines_until_ms: NOW + 60_000 };
  const from = { change_24h_from_ms: NOW - 86_400_000, live_inputs: inputs, last_trade_ms: NOW - 40 * 3_600_000 };
  const day = { ...coin("q").activity, events: 0, buyers: 0, sellers: 0 };
  const draw = (over: Parameters<typeof coin>[1]) => {
    const row = coin("q", { ...from, ...over });
    const view = homeCoinView(row, liveFigures(row, { nowMs: NOW }), { column: "new", hot: false, nowMs: NOW });
    return [view.spark, view.change?.text];
  };
  const curve = { venue: "blast_curve", activity: day };
  const pool = { lifecycle: "migrated", venue: "cetus", curve: null, last_trade_ms: null, activity: day };
  const spark = [[NOW - 7_200_000, "0.000025"], [NOW - 3_600_000, "0.000022"], [NOW - 60_000, "0.00002"]];
  const past_line = { from_ms: NOW - 12 * 86_400_000, closes_bps: [5_000, 12_500, 10_000] };
  const seen = [5_000, 12_500, 10_000, 10_000];
  assert.deepEqual(draw({ ...curve, spark, past_line }), [seen, undefined], "SUI's own move is never drawn as the coin's line");
  assert.deepEqual(draw({ ...pool, spark, past_line, dex_swaps: { scope: "cetus_bluefin", count: 0, market_checkpoint: 1, to_ms: NOW } }), [seen, undefined]);
  const past = coin("q", { ...from, ...curve, past_line });
  const { sparkPeriod, sparkSpan, sparkTrend } = homeCoinView(past, liveFigures(past, { window: "24h", nowMs: NOW }), { column: "new", hot: false, nowMs: NOW });
  assert.deepEqual([sparkPeriod, sparkSpan, sparkTrend], ["Past", "12d", "flat"], "labelled with its real reach, and neutral: it is no move");
  assert.deepEqual(draw({ ...curve, spark }), [[10_000, 10_000], undefined], "level when the read brings no last trades");
  assert.deepEqual(draw({ ...curve, last_trade_ms: NOW - 60_000 }), [[0.000025, 0.00002], "+1.8%"]);
  assert.deepEqual(draw({ ...pool, spark, dex_swaps: { scope: "cetus_bluefin", count: 4, market_checkpoint: 1, to_ms: NOW } })[0], [0.000025, 0.000022, 0.00002]);
});

test("on Trending's hour a pool's last trade says it was quiet for a day; a newer one does not", () => {
  const spark = [[NOW - 7_200_000, "0.0000200"], [NOW - 60_000, "0.0000201"]];
  const hour = { ...coin("q").activity, window: "1h" as const, from_ms: NOW - 3_600_000, events: 0, buyers: 0, sellers: 0, participants: 0 };
  const draw = (toMs: number | undefined, live: Parameters<typeof liveFigures>[1] = {}, count = 0) => {
    const past_line = { from_ms: NOW - 12 * 86_400_000, ...(toMs !== undefined && { to_ms: toMs }), closes_bps: [5_000, 12_500, 10_000] };
    const row = coin("q", { lifecycle: "migrated", venue: "bluefin", curve: null, last_trade_ms: null, activity: hour, spark, past_line,
      dex_swaps: { scope: "cetus_bluefin", count, market_checkpoint: 1, to_ms: NOW } });
    const view = homeCoinView(row, liveFigures(row, { window: "1h", nowMs: NOW, ...live }), { column: "graduated", hot: false, nowMs: NOW });
    return [view.spark, view.sparkPeriod, view.change?.text];
  };
  const seen = [[5_000, 12_500, 10_000, 10_000], "Past", undefined];
  assert.deepEqual(draw(NOW - 12 * 86_400_000), seen, "its last trades, not its quote coin's move");
  assert.deepEqual(draw(NOW - 86_460_000), seen, "its last minute ended a day ago");
  assert.deepEqual(draw(NOW - 86_460_000 + 1)[0], [0.00002, 0.0000201], "the trade can be at that minute's end, inside the day");
  assert.deepEqual(draw(NOW - 12 * 86_400_000, {}, 1)[0], [0.00002, 0.0000201], "someone swapped it in another pool this hour");
  // Trending also shows the day's change beside the hour's, from the same row.
  const swapped = (count: number) => coin("q", { lifecycle: "migrated", venue: "bluefin", curve: null, last_trade_ms: null, activity: hour,
    past_line: { from_ms: NOW - 12 * 86_400_000, to_ms: NOW - 2 * 86_400_000, closes_bps: [10_000] }, dex_swaps: { scope: "cetus_bluefin", count, market_checkpoint: 1, to_ms: NOW } });
  assert.deepEqual([0, 1].map((count) => liveFigures(swapped(count), { window: "24h", nowMs: NOW }).quiet), [true, undefined], "that swap makes the day's change its own too");
  assert.deepEqual(draw(undefined)[0], [0.00002, 0.0000201], "an older server's line has no time, and proves nothing");
  const atMs = NOW + 1_000;
  const stat = { checkpoint: 9, atMs, lifecycle: null, marketCapUsd: null, changeBps: null, holders: null, holdersAtMs: null, progressBps: null, windows: {}, tapeTrades: { "1h": { buys: 1, sells: 0, atMs } } };
  assert.deepEqual(draw(NOW - 12 * 86_400_000, { nowMs: atMs, stat: stat as never })[0], [0.00002, 0.0000201, 0.00002], "a live trade ends the quiet day at once");
});

test("a curve's full day without a trade is a zero on every surface, a row without that read says nothing", () => {
  const day = { ...coin("q").activity, events: 0, buyers: 0, sellers: 0 };
  const base = { checkpoint: 9, atMs: NOW + 1_000, lifecycle: null, marketCapUsd: null, changeBps: null, holders: null, holdersAtMs: null, progressBps: null, windows: {} };
  const zero = (over: Parameters<typeof coin>[1], live?: object) => {
    const row = coin("q", { venue: "blast_curve", last_trade_ms: null, volume_usd: null, activity: day, ...over });
    const figures = liveFigures(row, { nowMs: NOW + 1_000, ...(live && { stat: { ...base, ...live } as never }) });
    const { activity } = homeCoinView(row, figures, { column: "new", hot: false, nowMs: NOW + 1_000 });
    return [activity?.volume.text, figures.volume.usd, activity?.trades?.text];
  };
  assert.deepEqual(zero({}), ["$0", "0", "0"], "the figure filters, the table and the card share");
  assert.deepEqual(zero({ activity: { ...day, from_ms: 0, to_ms: 0 } }), [null, null, undefined], "a row from the lanes has no day behind it");
  assert.deepEqual(zero({ activity: { ...day, from_ms: NOW - 3_600_000 } }), [null, null, undefined], "nor has an hour's read");
  assert.deepEqual(zero({ activity: { ...day, scope: "followed" } }), [null, null, undefined], "nor has the count of the people followed");
  const volume = (usd: string, complete: boolean) => ({ dayVolume: { usd, complete, checkpoint: 9, atMs: NOW + 1_000 } });
  assert.deepEqual(zero({}, volume("0.00", true)), ["$0", "0", "0"], "a complete zero from the stream says the same");
  assert.deepEqual(zero({}, volume("0.00", false)), [null, null, undefined], "a partial zero leaves trades out");
  const flow = { windows: { "24h": { changeBps: null, volumeUsd: "0.50", atMs: NOW + 1_000 } } };
  assert.deepEqual(zero({}, flow), [null, null, undefined], "part of a sum is not nothing");
  // 250 buys of $0.008: too small to count as trades, but $2 all the same.
  const dust = [{ coin_type: "0x2::sui::SUI", symbol: "SUI", decimals: 9, atoms: "1000000000", usd: "2.00", usd_complete: true }];
  assert.deepEqual(zero({ activity: { ...day, bought: dust } }).slice(0, 2), ["$2", "2"], "the coin's own sum stands");
});

test("the first live trade after a quiet day keeps the coin's move and line once its count lapses", () => {
  const inputs = { circulating_supply: "1000000000000000000", open_24h_usd: "0.000025", open_24h_until_ms: NOW + 48 * 3_600_000, baselines_until_ms: NOW + 48 * 3_600_000 };
  const row = coin("q", {
    venue: "blast_curve", last_trade_ms: NOW - 40 * 3_600_000, volume_usd: null, change_24h_from_ms: NOW - 86_400_000, live_inputs: inputs,
    activity: { ...coin("q").activity, events: 0, buyers: 0, sellers: 0 },
  });
  const atMs = NOW + 1_000;
  const stat = {
    checkpoint: 9, atMs, lifecycle: null, marketCapUsd: "22000", changeBps: 1_000, holders: null, holdersAtMs: null, progressBps: null, windows: {},
    dayVolume: { usd: "12.00", complete: true, checkpoint: 9, atMs }, tapeTrades: { "24h": { buys: 1, sells: 0, atMs } },
  };
  const at = (nowMs: number, live: object | null = stat) => {
    const view = homeCoinView(row, liveFigures(row, { nowMs, ...(live && { stat: live as never }) }), { column: "new", hot: false, nowMs });
    return [view.change !== null, view.sparkPeriod, view.activity?.volume.text, view.activity?.trades?.text];
  };
  assert.deepEqual(at(NOW + 1_000, null), [false, "Past", "$0", "0"]);
  assert.deepEqual(at(NOW + 2_000), [true, "24h", "$12", "1"]);
  assert.deepEqual(at(NOW + 62_000), [true, "24h", "$12", undefined], "the count lapsed, the trade did not");
  assert.deepEqual(at(NOW + 86_400_000 + 2_000).slice(0, 2), [false, "Past"], "a day later it is quiet again");
  // A buy without a dollar value is a trade too: its move outlives the count as well.
  const unpriced = { ...stat, dayVolume: undefined };
  assert.deepEqual(at(NOW + 62_000, unpriced), [true, "24h", null, undefined]);
  // A tally six hours on still holds the one trade. It says when it was counted, not that anyone traded again.
  const later = { ...stat, dayVolume: undefined, tapeTrades: { "24h": { buys: 1, sells: 0, atMs: NOW + 6 * 3_600_000 } } };
  assert.deepEqual(at(NOW + 7 * 3_600_000, later).slice(0, 2), [true, "24h"]);
  assert.deepEqual(at(NOW + 25 * 3_600_000, later).slice(0, 2), [false, "Past"], "the trade itself can be no newer than a day");
  // The pool's own frames keep the time once the minute that held the buy is empty again.
  const emptied = { ...stat, dayVolume: undefined, tapeTrades: { "1m": { buys: 0, sells: 0, atMs: NOW + 240_000 } }, tradedSinceMs: NOW + 60_000 };
  assert.deepEqual(at(NOW + 240_000, emptied).slice(0, 2), [true, "24h"]);
  // Trades under a cent and a price-only frame dated after them are no trade since the read.
  assert.deepEqual(at(NOW + 62_000, { ...stat, tapeTrades: undefined }).slice(0, 2), [false, "Past"], "a curve's volume alone");
  assert.deepEqual(at(NOW + 62_000, { ...stat, dayVolume: undefined, tapeTrades: undefined, windows: { "24h": { changeBps: 1_000, volumeUsd: "12.00", atMs } } }).slice(0, 2), [false, "Past"], "an older sum under a newer price");
});

test("a trade keeps its coin's move when the one the read knew leaves the day, and a sum the read outdates does not", () => {
  const day = 86_400_000;
  const inputs = { circulating_supply: "1000000000000000000", open_24h_usd: "0.000025", open_24h_until_ms: NOW + 2 * day, baselines_until_ms: NOW + 2 * day };
  const stat = (over: object) => ({ checkpoint: 9, atMs: NOW, lifecycle: null, marketCapUsd: null, changeBps: null, holders: null, holdersAtMs: null, progressBps: null, windows: {}, ...over });
  const move = (row: AppHomeCoin, nowMs: number, over: object) => {
    const { change } = homeCoinView(row, liveFigures(row, { nowMs, stat: stat(over) as never }), { column: "new", hot: false, nowMs });
    return change?.text;
  };
  const curve = coin("q", { venue: "blast_curve", last_trade_ms: NOW - day + 60_000, live_inputs: inputs });
  const buys = (atMs: number) => ({ tapeTrades: { "24h": { buys: 1, sells: 0, atMs } } });
  assert.ok(move(curve, NOW + 240_000, buys(NOW + 120_000)), "yesterday's trade had left by the count, so its buy is new");
  assert.equal(move(curve, NOW + 240_000, buys(NOW + 30_000)), undefined, "this count may still hold yesterday's");
  const minutes = (atMs: number) => ({ tapeTrades: { "5m": { buys: 1, sells: 0, atMs } } });
  const sixLeft = { ...curve, last_trade_ms: NOW - day + 360_000 };
  assert.ok(move(sixLeft, NOW + 380_000, minutes(NOW + 310_000)), "five minutes that began after the read cannot hold yesterday's");
  // A buy five seconds after the read has left the hour an hour and 35 seconds on, as the hour's own count says.
  const later = NOW + 3_635_000;
  const counts = { "1h": { buys: 0, sells: 0, atMs: later }, "24h": { buys: 1, sells: 0, atMs: later } };
  const idle = { ...curve, last_trade_ms: NOW - 2 * day };
  assert.equal(liveFigures(idle, { window: "1h", nowMs: later, stat: stat({ tapeTrades: counts }) as never }).liveTradeWindow, null);
  const pool = coin("q", { venue: "cetus", last_trade_ms: null, live_inputs: inputs, dex_volume: { usd: "0.00", usd_complete: true }, dex_swaps: { scope: "cetus_bluefin", count: 0, market_checkpoint: 100, to_ms: NOW } });
  const sum = (checkpoint: number) => ({ dayVolume: { usd: "50.00", complete: true, checkpoint, atMs: NOW + 1_000 } });
  assert.ok(move(pool, NOW + 2_000, sum(101)));
  assert.equal(move(pool, NOW + 2_000, sum(99)), undefined, "the read already saw past that checkpoint");
});

test("a lane placeholder cannot confirm nobody traded", () => {
  const quiet = coin("quiet", { last_trade_ms: null, change_24h_bps: null });
  const activity = {
    ...quiet.activity, participants: 0, events: 0, buyers: 0, sellers: 0, from_ms: NOW,
  };
  const ctx = { column: "new", hot: false, nowMs: NOW } as const;
  const laneOnly = { ...quiet, activity };
  const full = { ...quiet, activity: { ...activity, from_ms: NOW - 86_400_000 } };
  assert.equal(homeCoinView(laneOnly, liveFigures(laneOnly), ctx).changeMissing, "no-baseline");
  assert.equal(homeCoinView(full, liveFigures(full), ctx).changeMissing, "no-trades");
  const migrated = { ...full, venue: "cetus", lifecycle: "migrated" };
  assert.equal(homeCoinView(migrated, liveFigures(migrated), ctx).changeMissing, "no-baseline", "an empty tape cannot prove there were no DEX swaps");
  const covered = { ...migrated, dex_swaps: { scope: "cetus_bluefin" as const, count: 0, to_ms: NOW, market_checkpoint: 50 } };
  assert.equal(homeCoinView(covered, liveFigures(covered), ctx).changeMissing, "no-trades");
  const lagging = { ...covered, dex_swaps: { ...covered.dex_swaps, to_ms: NOW - 60_000 } };
  assert.equal(homeCoinView(lagging, liveFigures(lagging), ctx).changeMissing, "no-baseline", "an older window cannot certify the latest zeros");
  const swaps = { ...covered, change_24h_bps: 180, activity: { ...covered.activity, window: "1h" as const, from_ms: NOW - 3_600_000 }, dex_swaps: { ...covered.dex_swaps, count: 3 } };
  const daily = liveFigures(swaps, { window: "24h" });
  assert.deepEqual([daily.dexTrades, homeCoinView(swaps, daily, ctx).change?.text], [null, "+1.8%"], "unpriced hourly trades establish activity for the daily comparison");
});

test("claim-only activity cannot rank a coin by its quote's move", () => {
  const ordinary = coin("active");
  const claimed = coin("quiet", {
    launched_ms: NOW - 2 * 86_400_000, last_trade_ms: null, volume_usd: "1000.00",
    activity: { ...ordinary.activity, events: 3, buyers: 0, sellers: 0, backers: 1, claimers: 2 },
  });
  const figures = liveFigures(claimed);
  const view = homeCoinView(claimed, figures, { column: "graduated", hot: false, nowMs: NOW });
  assert.equal(view.change, null);
  assert.equal(trendingChange(claimed, figures, "24h", NOW).note, "No trades in the last 24 hours");
  const still = { ...claimed, change_24h_bps: null };
  assert.equal(missingChange(homeCoinView(still, liveFigures(still), { column: "graduated", hot: false, nowMs: NOW })).note, "No trades in the last 24 hours");
  assert.equal(trendingChange(still, liveFigures(still), "24h", NOW).text, "", "no dash: the cell draws the placeholder");
  assert.equal(windowMove(claimed, figures, "24h", NOW), null, "Gainers ranks only traded coins, so the row sorts last");
  // A coin with no 1 h comparison carries its 24 h move: under 1 h it has no move to rank by.
  const fallback = { ...liveFigures(ordinary), changeBps: 40_000, changeWindow: "24h" as const };
  assert.equal(windowMove(ordinary, fallback, "1h", NOW), null, "a 24 h move never ranks a 1 h Gainers list");
});

test("the selected DEX window governs activity after a rollover and stale counts cannot confirm a move", () => {
  const base = coin("rollover");
  const row: AppHomeCoin = {
    ...base,
    venue: "cetus",
    lifecycle: "migrated",
    last_trade_ms: null,
    activity: { ...base.activity, window: "1h", from_ms: NOW - 3_600_000, buyers: 0, sellers: 0 },
    dex_swaps: { scope: "cetus_bluefin", count: 3, market_checkpoint: 50, to_ms: NOW },
    dex_volume: {
      usd: "20", usd_complete: true,
      venues: { cetus: { usd: "20", usd_complete: true }, bluefin: { usd: "0", usd_complete: true } },
    },
    volume_usd: "20",
  };
  const daily = {
    ...row, last_trade_ms: NOW - 18_000_000,
    activity: { ...row.activity, window: "24h" as const, from_ms: NOW - 86_400_000 },
  };
  const dayFigures = liveFigures(daily, { window: "24h" });
  assert.equal(windowHasTrades(daily, dayFigures, "24h"), true);
  assert.equal(windowHasTrades(daily, dayFigures, "1h"), null, "daily counts cannot prove hourly activity");
  const earlier = liveFigures(row, { window: "1h" });
  assert.equal(windowHasTrades(row, earlier, "1h"), true);
  const rolled = { ...earlier, dexTrades: 0, dexAsOfMs: NOW + 60_000 };
  assert.equal(windowHasTrades(row, rolled, "1h"), false);
  const stale = { ...row, dex_swaps: { ...row.dex_swaps!, to_ms: NOW - 7_200_000 } };
  assert.equal(windowHasTrades(stale, liveFigures(stale, { window: "1h" }), "1h"), null);
});

test("a DEX count a little behind the read's clock still proves its hour of trades", () => {
  // The live DEEP row on dev: the hour's swap count is cut at the indexer's clock, a few hundred
  // milliseconds behind the read's activity clock. Its window starts at the first whole minute after
  // that clock less an hour (as blast-infra counts minutes), so it lies inside the read's hour.
  const base = coin("deep");
  const lagging: AppHomeCoin = {
    ...base,
    venue: "cetus", lifecycle: "migrated", curve: null, last_trade_ms: null, progress_bps: 10_000,
    change_24h_bps: 545, price_as_of_ms: NOW - 10_000,
    live_inputs: {
      total_supply: "1000000000000000000", circulating_supply: "1000000000000000000",
      open_1h_usd: "0.0000196", open_24h_usd: null, baselines_until_ms: NOW + 180_000,
    },
    activity: { ...base.activity, window: "1h", from_ms: NOW - 3_600_000, participants: 0, events: 0, buyers: 0, sellers: 0 },
    dex_swaps: { scope: "cetus_bluefin", count: 2_969, market_checkpoint: 50, to_ms: NOW - 266 },
    dex_volume: {
      usd: "99596.69", usd_complete: false,
      venues: { cetus: { usd: "72398.72", usd_complete: false }, bluefin: { usd: "27197.97", usd_complete: false } },
    },
  };
  const figures = liveFigures(lagging, { window: "1h", nowMs: NOW });
  assert.equal(windowHasTrades(lagging, figures, "1h", NOW), true);
  assert.equal(windowMove(lagging, figures, "1h", NOW), 204, "$0.00002 against the hour's open of $0.0000196");
  assert.equal(trendingChange(lagging, figures, "1h", NOW).text, "+2.0%");
  // The same count read through the rank's DEX metrics (no count on the read) proves the same hour.
  const ranked = { ...lagging, dex_swaps: undefined };
  const rankFigures = { ...liveFigures(ranked, { window: "1h", nowMs: NOW }), dexTrades: 2_969, dexAsOfMs: NOW - 266 };
  assert.equal(windowHasTrades(ranked, rankFigures, "1h", NOW), true);
  // With the read's clock 100 ms past a minute, the 266 ms lag crosses that minute, so the count's first whole minute begins before the hour.
  const unaligned = NOW + 100;
  const crossed = { ...lagging, activity: { ...lagging.activity, from_ms: unaligned - 3_600_000, to_ms: unaligned }, dex_swaps: { ...lagging.dex_swaps!, to_ms: unaligned - 266 } };
  assert.equal(windowHasTrades(crossed, liveFigures(crossed, { window: "1h", nowMs: unaligned }), "1h", unaligned), true, "a minute inside the lag");
  // The read's own count proves the hour when the figures carry no DEX clock of their own.
  assert.equal(windowHasTrades(crossed, { ...liveFigures(crossed, { window: "1h", nowMs: unaligned }), dexAsOfMs: null }, "1h", unaligned), true, "the read's count");
  // A day read proves the hour by its own count over the last hour, cut at the same clock.
  const day = { ...lagging, launched_ms: NOW - 30 * 86_400_000, activity: { ...lagging.activity, window: "24h" as const, from_ms: NOW - 86_400_000 }, dex_swaps: { ...lagging.dex_swaps!, count: 37_000 } };
  const dayFigures = liveFigures(day, { window: "1h", nowMs: NOW });
  assert.equal(windowHasTrades(day, dayFigures, "1h", NOW), null, "the day's count says nothing about the hour");
  const hourCount = (count: number, toMs: number) => ({ ...day, dex_swaps_1h: { scope: "cetus_bluefin" as const, count, market_checkpoint: 50, to_ms: toMs } });
  assert.equal(windowHasTrades(hourCount(3, NOW - 266), dayFigures, "1h", NOW), true);
  assert.equal(windowMove(hourCount(3, NOW - 266), dayFigures, "1h", NOW), 204);
  assert.equal(windowHasTrades(hourCount(0, NOW - 266), dayFigures, "1h", NOW), false, "a fresh zero: no trades in the hour");
  assert.equal(trendingChange(hourCount(0, NOW - 266), dayFigures, "1h", NOW).note, "No trades in the last 1 hour");
  assert.equal(windowHasTrades(hourCount(0, NOW - 6_000), dayFigures, "1h", NOW), null, "a zero cut before the read's clock says nothing");
  // A row kept past a failed refresh: two minutes on, the count's first minutes have left the screen's hour.
  assert.equal(windowHasTrades(hourCount(3, NOW - 266), dayFigures, "1h", NOW + 120_000), null, "an hour count older than the screen's hour");
  // A zero stands between refreshes, and lapses once a refresh is overdue.
  assert.equal(windowHasTrades(hourCount(0, NOW - 266), dayFigures, "1h", NOW + 30_000), false, "a zero between refreshes");
  assert.equal(windowHasTrades(hourCount(0, NOW - 266), dayFigures, "1h", NOW + 120_000), null, "a zero kept after a failed refresh");
  // A read 30 s past the minute: the zero's first whole minute starts 30 s into the hour, so it proves nothing.
  const late = NOW + 30_000;
  const lateDay = { ...hourCount(0, late - 200), activity: { ...day.activity, from_ms: late - 86_400_000, to_ms: late } };
  assert.equal(windowHasTrades(lateDay, liveFigures(lateDay, { window: "1h", nowMs: late }), "1h", late), null, "a zero that misses the hour's first seconds");
  // The server sends the hour alone when the day is not covered yet.
  const hourOnly = (count: number) => ({ ...hourCount(count, NOW - 266), dex_swaps: undefined, dex_volume: undefined });
  assert.equal(windowHasTrades(hourOnly(3), liveFigures(hourOnly(3), { window: "1h", nowMs: NOW }), "1h", NOW), true, "the hour alone");
  assert.equal(windowHasTrades(hourOnly(0), liveFigures(hourOnly(0), { window: "1h", nowMs: NOW }), "1h", NOW), false, "a zero hour alone");
  assert.equal(windowHasTrades(hourCount(3, NOW - 61_000), dayFigures, "1h", NOW), null, "an hour that began before the read's");
  // A count whose whole minutes begin before the read's hour still proves nothing about it.
  const early = { ...lagging, dex_swaps: { ...lagging.dex_swaps!, to_ms: NOW - 61_000 } };
  assert.equal(windowHasTrades(early, liveFigures(early, { window: "1h", nowMs: NOW }), "1h", NOW), null);
  // On the unaligned clock too: a count cut 70 s behind begins its first minute 65 s before the hour.
  const lateCut = { ...crossed, dex_swaps: { ...crossed.dex_swaps!, to_ms: unaligned - 70_000 } };
  assert.equal(windowHasTrades(lateCut, liveFigures(lateCut, { window: "1h", nowMs: unaligned }), "1h", unaligned), null);
});

test("an older coin we started to record today never calls its short move 24 hours", () => {
  const say = (row: AppHomeCoin) => {
    const figures = liveFigures(row);
    const view = homeCoinView(row, figures, { column: "graduated", hot: false, nowMs: NOW });
    const { say, period } = trendingChange(row, figures, "24h", NOW);
    return [rowLabel(view, false).match(/\+1\.8% [^,]+/)?.[0], say, period, view.change?.period, view.sparkSpan];
  };
  const today: Partial<AppHomeCoin> = { change_24h_from_ms: NOW - 3.5 * 3_600_000, spark: [[NOW - 7_200_000, "0.000019"], [NOW, "0.00002"]] };
  const partial = ["+1.8% in 3 hours", "up 1.8% over 3 hours", "3h", "3h", "3h"];
  const day = ["+1.8% in 24 hours", "up 1.8% over 24 hours", undefined, undefined, undefined];
  assert.deepEqual(say(coin("old", { ...today, launched_ms: NOW - 400 * 86_400_000 })), partial);
  const minutes = (count: number) => say(coin("old", { ...today, launched_ms: null, change_24h_from_ms: NOW - count * 60_000 }))[2];
  assert.deepEqual([25, 115, 120, 380, 445].map(minutes), ["25m", "1h 55m", "2h", "6h 20m", "7h"], "never the 1h or 6h window's name for a longer time");
  assert.deepEqual([0.25, 5, 10, 60, 60.75, 61, 360].map(minutes), ["<10m", "<10m", "10m", "~1h", "~1h", "1h 1m", "~6h"], "nor for the same time, and never a minute it has not covered");
  assert.deepEqual(say(coin("undated", { ...today, launched_ms: null })), partial);
  assert.deepEqual(say(coin("launched", { ...today, launched_ms: NOW - 4 * 3_600_000 })), day, "a new coin's day is its whole life");
  assert.deepEqual(say(coin("tracked", { launched_ms: NOW - 400 * 86_400_000 })), day);
});

test("an older traded coin with no baseline reports a missing comparison, not no trades", () => {
  const traded = coin("old", { launched_ms: NOW - 2 * 86_400_000, change_24h_bps: null });
  const figures = liveFigures(traded);
  const view = homeCoinView(traded, figures, { column: "graduated", hot: false, nowMs: NOW });
  assert.equal(view.change, null);
  assert.equal(missingChange(view).note, "Price comparison over the last 24 hours unavailable");
  assert.equal(trendingChange(traded, figures, "24h", NOW).note, "Price comparison over the last 24 hours unavailable");
  assert.equal(trendingChange(traded, figures, "1h", NOW).note, "Price comparison over the last 1 hour unavailable",
    "a 24-hour activity read must not claim nobody traded in the other window");
});

test("confirmed one-hour buying supports a named day fallback without inventing a one-hour baseline", () => {
  const ordinary = coin("active");
  const traded = coin("hour", {
    launched_ms: NOW - 2 * 86_400_000, last_trade_ms: null,
    activity: { ...ordinary.activity, window: "1h", from_ms: NOW - 3_600_000 },
  });
  const figures = liveFigures(traded, { window: "1h" });
  const view = homeCoinView(traded, figures, { column: "graduated", hot: false, nowMs: NOW });
  assert.equal(view.changePeriod, "24 hours");
  assert.deepEqual(view.change, { text: "+1.8%", dir: "up", bps: 180 });
  assert.equal(trendingChange(traded, figures, "24h", NOW).text, "+1.8%");
  assert.equal(trendingChange(traded, figures, "1h", NOW).note, "Price comparison over the last 1 hour unavailable");
});

test("a day row uses its actual last buy or sell to verify a shorter price comparison", () => {
  const base = coin("day", { launched_ms: NOW - 2 * 86_400_000, live_inputs: { open_1h_usd: "0.00001" } });
  const short = liveFigures(base, { window: "1h" });
  assert.notEqual(trendingChange(base, short, "1h", NOW).text, "");
  const fourHoursAgo = { ...base, last_trade_ms: NOW - 4 * 3_600_000 };
  assert.deepEqual([trendingChange(fourHoursAgo, short, "1h", NOW).text, windowMove(fourHoursAgo, short, "1h", NOW)], ["", null],
    "day counts alone cannot verify the hour");
});

test("Trending distinguishes an external pool, a Blast presale and an actual curve", () => {
  const curve = coin("a", { launch_id: "curve" });
  const tracked = coin("b", { launch_id: null, presale_id: null, curve: null, progress_bps: null });
  const presale = coin("c", {
    launch_id: null, presale_id: "sale", curve: null, progress_bps: null,
    activity: { ...curve.activity, events: 5, buyers: 0, sellers: 0, backers: 5 },
  });
  const toTable = (row: AppHomeCoin) => {
    const figures = liveFigures(row);
    const card = homeCoinView(row, figures, { column: "new", hot: false, nowMs: NOW });
    return trendingRow({ row, coin: card, figures, other: figures, timeframe: "24h", rank: 1, quickBuy: null, busy: false, nowMs: NOW });
  };
  const [curveRow, trackedRow, presaleRow] = [toTable(curve), toTable(tracked), toTable(presale)];
  assert.deepEqual([curveRow.blast, trackedRow.blast, presaleRow.blast], [true, false, true]);
  assert.deepEqual([curveRow.coin.progress, trackedRow.coin.progress, presaleRow.coin.progress], [50, null, null]);
  assert.equal(curveRow.trades?.text, "7");
  assert.equal(trackedRow.trades?.text, "7");
  assert.equal(presaleRow.trades, null, "commitments are not trades");
});

test("Trending and the activity line show one total trade count, never a DEX tag", () => {
  const row = coin("d", { launch_id: null, presale_id: null, curve: null, progress_bps: null, venue: "cetus", lifecycle: "migrated" });
  const figures = { ...liveFigures(row), dexTrades: 1_184, dexTradeSides: { buys: 800, sells: 384 } };
  const card = homeCoinView(row, figures, { column: "graduated", hot: false, nowMs: NOW });
  const table = trendingRow({ row, coin: card, figures, other: figures, timeframe: "24h", rank: 1, quickBuy: null, busy: false, nowMs: NOW });
  assert.equal(table.trades?.text, "1,184");
  assert.equal(table.trades?.say, "1,184 trades in the last 24 hours. 800 buys and 384 sells in the last 24 hours");
  assert.equal(card.activity?.trades?.label, `1,184 trades in the last ${SPOKEN_WINDOW[figures.volume.window]}`);
  assert.doesNotMatch(JSON.stringify([table.trades, card.activity]), /DEX|Cetus|Bluefin swaps/);
  // A covered total with no split never borrows the live tape's buys and sells: the two would not add up.
  const unsplit = { ...figures, dexTradeSides: undefined, tapeTrades: { buys: 3, sells: 1, atMs: NOW } };
  const unsplitCard = homeCoinView(row, unsplit, { column: "graduated", hot: false, nowMs: NOW });
  assert.equal(unsplitCard.activity?.trades?.text, "1.2K");
  assert.equal(unsplitCard.activity?.tradeSides, undefined);
  // A filling curve has no DEX count: its fresh tape gives both the count and the split.
  const curve = coin("e", { launch_id: "curve" });
  const tape = { ...liveFigures(curve), dexTrades: null, dexTradeSides: undefined, tapeTrades: { buys: 3, sells: 1, atMs: NOW } };
  const curveCard = homeCoinView(curve, tape, { column: "new", hot: false, nowMs: NOW });
  assert.equal(curveCard.activity?.trades?.text, "4");
  assert.deepEqual([curveCard.activity?.tradeSides?.buys, curveCard.activity?.tradeSides?.sells], ["3", "1"]);
  // The tape lapses after a quiet minute: the read's own split holds both, over its own window only.
  const lapsed = { ...tape, tapeTrades: undefined };
  const quiet = { ...curve, curve_trades: { buys: 2, sells: 1 } };
  const quietCard = homeCoinView(quiet, lapsed, { column: "new", hot: false, nowMs: NOW });
  assert.deepEqual([quietCard.activity?.trades?.text, quietCard.activity?.tradeSides?.buys, quietCard.activity?.tradeSides?.sells], ["3", "2", "1"]);
  assert.equal(windowTrades(quiet, lapsed, quiet.activity.window === "24h" ? "1h" : "24h")?.buys, undefined);
  assert.equal(windowTrades(quiet, tape, quiet.activity.window)?.buys, 3, "a fresh tape comes first");
  assert.equal(windowTrades({ ...quiet, last_trade_ms: quiet.activity.to_ms + 1 }, lapsed, quiet.activity.window)?.buys, undefined, "a trade came after the read");
  assert.equal(windowTrades({ ...quiet, activity: { ...quiet.activity, events: 0 } }, lapsed, quiet.activity.window)?.buys, undefined, "only trades under a cent: the coin reads as quiet");
  // A graduated coin with no covered count and no fresh tape shows no total: its tracked events are not all its trades.
  const uncovered = { ...liveFigures(row), dexTrades: null, dexTradeSides: undefined, tapeTrades: undefined };
  const uncoveredCard = homeCoinView(row, uncovered, { column: "graduated", hot: false, nowMs: NOW });
  assert.equal(uncoveredCard.activity?.trades, undefined);
  assert.equal(trendingRow({ row, coin: uncoveredCard, figures: uncovered, other: uncovered, timeframe: "24h", rank: 1, quickBuy: null, busy: false, nowMs: NOW }).trades, null);
  assert.equal(rowStats(row, uncovered).tx, undefined);
});

test("Home uses a listed coin's own art for the exact coin type", () => {
  const oldie = coreCoin(listedType("OLDIE"))!;
  const metadata = "https://example.test/other-oldie.png";
  for (const [type, art] of [[oldie.coinType, oldie.logoUrl], ["0xa::oldie::OLDIE", metadata]]) {
    const row = coin("a", { coin_type: type, icon_url: metadata, symbol: "OLDIE" });
    assert.equal(homeCoinView(row, liveFigures(row), { column: "graduated", hot: false, nowMs: NOW }).logo, art);
  }
});

test("view: a lane-only row's undated window cannot let a day-old trade vouch for SUI's move", () => {
  // `laneRowOf` builds the row the live lane adds before the read has it: its activity window is undated.
  const undated = { scope: "pool", window: "24h", from_ms: 0, to_ms: 0, participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [] };
  const still = coin("g", { activity: undated, volume_usd: "0.00", last_trade_ms: NOW - 3 * 86_400_000, change_24h_bps: -164 });
  const figures = liveFigures(still, { window: "24h" });
  assert.equal(windowHasTrades(still, figures, "24h"), null, "no clock: say nothing rather than measure from 1970");
  const view = homeCoinView(still, figures, { column: "graduating", hot: false, nowMs: NOW });
  assert.equal(view.change, null, "a curve that sat still all day: SUI's move, never its own");
  const traded = coin("h", { activity: undated, volume_usd: "0.00", last_trade_ms: NOW - 3_600_000, change_24h_bps: -164 });
  assert.deepEqual(homeCoinView(traded, liveFigures(traded, { window: "24h" }), { column: "graduating", hot: false, nowMs: NOW }).change,
    { text: "−1.6%", dir: "down", bps: -164 }, "a trade inside the day, dated by the screen's clock, still shows its move");
});

test("view: a 1h change keeps the day's line when the hour holds too few points, drawn neutral", () => {
  // The read's day line: 48 points, one every 30 minutes, falling all day.
  const spark = Array.from({ length: 48 }, (_, n) => [NOW - (47 - n) * 1_800_000, (0.00003 - n * 0.0000002).toFixed(8)]);
  const row = coin("hour", { spark, mobile_market: { change_1h_bps: 250 } });
  const ctx = { column: "graduated", hot: false, nowMs: NOW } as const;
  const hour = homeCoinView(row, liveFigures(row, { window: "1h" }), ctx);
  assert.deepEqual(hour.change, { text: "+2.5%", dir: "up", bps: 250 });
  assert.equal(hour.spark?.length, 48);
  assert.equal(hour.sparkPeriod, "24h");
  assert.equal(hour.sparkTrend, "flat", "a day line beside a 1h change takes neither the change's colour nor its own");
  // A live tick adds a point but never flips the line to a stub of the hour's few read points.
  const tick = { coin_type: row.coin_type, usd_price: "0.000021", as_of_ms: NOW + 60_000 };
  const live = homeCoinView(row, liveFigures(row, { window: "1h", price: tick }), ctx);
  assert.equal(live.sparkPeriod, "24h");
  assert.equal(live.spark?.length, 49);
  const day = homeCoinView(row, liveFigures(row), ctx);
  assert.equal(day.sparkPeriod, "24h");
  assert.equal(day.sparkTrend, "up");
});

test("view: a 1h line drawn from the hour's own points takes the 1h change's colour", () => {
  const spark = Array.from({ length: 6 }, (_, n) => [NOW - (5 - n) * 600_000, "0.00002"]);
  const row = coin("dense", { spark, mobile_market: { change_1h_bps: -300 } });
  const view = homeCoinView(row, liveFigures(row, { window: "1h" }), { column: "graduated", hot: false, nowMs: NOW });
  assert.equal(view.sparkPeriod, "1h");
  assert.equal(view.sparkTrend, "down");
});

test("view: a live price newer than the read moves the line's window with it", () => {
  // Read points every 5 minutes up to NOW - 30 minutes; a live price at NOW.
  const spark = Array.from({ length: 13 }, (_, n) => [NOW - 30 * 60_000 - (12 - n) * 300_000, "0.00002"]);
  const row = coin("anchor", { spark, price_as_of_ms: NOW - 30 * 60_000, mobile_market: { change_1h_bps: 120 },
    live_inputs: { circulating_supply: "1000000000000000000", baselines_until_ms: NOW + 60_000 } });
  const tick = { coin_type: row.coin_type, usd_price: "0.000021", as_of_ms: NOW };
  const view = homeCoinView(row, liveFigures(row, { window: "1h", price: tick }), { column: "graduated", hot: false, nowMs: NOW });
  // Inside NOW - 1h: the read's points from NOW - 60m to NOW - 30m (7), then the live price.
  assert.equal(view.sparkPeriod, "1h");
  assert.equal(view.spark?.length, 8);
});

test("view: a partly priced volume shows no +, and the label calls it a priced subtotal", () => {
  const base = coin("part");
  const row = coin("part", { dex_volume: { usd: "5849.2", usd_complete: false }, activity: { ...base.activity, window: "1h", from_ms: NOW - 3_600_000 } });
  const figures = liveFigures(row, { window: "1h" });
  assert.equal(figures.volume.text, "$5.8K");
  const view = homeCoinView(row, figures, { column: "graduated", hot: false, nowMs: NOW });
  assert.equal(view.activity?.volume.text, "$5.8K");
  assert.match(view.activity?.volume.label ?? "", /priced subtotal/);
});

test("view: a rank-only row shows a partly priced volume without its +, as the full row will", () => {
  const ranked = { window: "1h", coin_type: "0xr::c::C", symbol: "R", name: "r coin", icon_url: null, presale_id: null, lifecycle: "migrated",
    metrics: { volume_usd: "5849.2", volume_complete: false, trades: null, trade_sides: null, volume_5m: null } };
  const view = rankedHomeCoinView(ranked as unknown as Parameters<typeof rankedHomeCoinView>[0], NOW);
  assert.equal(view.activity?.volume.text, "$5.8K");
  assert.match(view.activity?.volume.label ?? "", /priced subtotal/);
});

// A sale names the venue it will migrate to when it is created, so a migrator venue sits on a sale
// that is still raising and has no pool at all. Read as a pool, Home would not say nobody traded
// without a covered DEX zero, so a sale nobody had committed to called its comparison unavailable.
test("a sale that only names its migration venue is not a pool yet", () => {
  const idle = { participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0 };
  const sale = (over: Record<string, unknown>) => coin("s", {
    launch_id: null, presale_id: "sale", curve: null, progress_bps: null, last_trade_ms: null, change_24h_bps: null,
    activity: { ...coin("s").activity, ...idle }, ...over,
  });
  const verdict = (row: AppHomeCoin) => windowHasTrades(row, liveFigures(row), "24h");

  assert.equal(verdict(sale({ lifecycle: "open", venue: "cetus" })), false, "nobody has committed to it yet");
  assert.equal(verdict(sale({ lifecycle: "pending", venue: "bluefin" })), false, "not open yet, and no pool named it");
  assert.equal(verdict(sale({ lifecycle: "cancelled", venue: "cetus" })), false, "it never reached its venue");
  // Once it migrates the pool is real, and only its own covered zero can say nobody traded in it.
  assert.equal(verdict(sale({ lifecycle: "migrated", venue: "cetus" })), null, "a real pool needs its own zero");
  // A coin that was never a Blast launch has had its pool all along. The wire sends it `migrated`.
  const ecosystem = coin("e", {
    launch_id: null, presale_id: null, curve: null, progress_bps: null, last_trade_ms: null, change_24h_bps: null,
    venue: "cetus", lifecycle: "migrated", activity: { ...coin("e").activity, ...idle },
  });
  assert.equal(verdict(ecosystem), null, "an ecosystem pool is a pool");
  // A sale's commitments were never trades, whatever venue it names: any row with backers is turned down.
  const committed = sale({ lifecycle: "open", venue: "cetus", activity: { ...coin("s").activity, events: 5, buyers: 0, sellers: 0, backers: 5 } });
  assert.equal(trackedTrades(committed, "24h"), null, "commitments are not trades");
});

// `graduatedRow` (`app-home-live.ts`) flips a coin's lifecycles the moment a live frame says it
// migrated, and keeps `blast_curve` until the next read replaces the row. The curve's own word is
// what says the pool is there, so reading the venue alone would demote the coin for those seconds.
test("a curve coin that just graduated is a pool, though its venue is still the curve", () => {
  const graduated = coin("g", { lifecycle: "migrated", venue: "blast_curve", curve: { lifecycle: "migrated", progress_bps: 10_000, quote_remaining: "0" } });
  assert.equal(trackedTrades(graduated, "24h"), null, "a pool has no tracked total to fall back on");

  const filling = coin("f", { lifecycle: "migrated", venue: "blast_curve" });
  assert.equal(trackedTrades(filling, "24h"), 7, "a filling curve keeps the count it has");
  const ready = coin("r", { lifecycle: "migrated", venue: "blast_curve", curve: { lifecycle: "migration_ready", progress_bps: 10_000, quote_remaining: "0" } });
  assert.equal(trackedTrades(ready, "24h"), 7, "full and waiting still has no pool");
  // The hour's zero only speaks for a pool, so a curve never borrows it. The window is left too
  // short to stand on its own (`noTradesVerdict`), so the hour count is what answers.
  const hour = { scope: "cetus_bluefin" as const, count: 0, to_ms: NOW, market_checkpoint: 50 };
  const quiet = { last_trade_ms: null, change_24h_bps: null, activity: { ...coin("h").activity, window: "1h" as const, from_ms: NOW, to_ms: NOW, events: 0, buyers: 0, sellers: 0, participants: 0 } };
  const onCurve = coin("h", { lifecycle: "migrated", venue: "blast_curve", dex_swaps_1h: hour, ...quiet });
  const onPool = coin("h", { lifecycle: "migrated", venue: "blast_curve", dex_swaps_1h: hour, curve: { lifecycle: "migrated", progress_bps: 10_000, quote_remaining: "0" }, ...quiet });
  assert.equal(windowHasTrades(onCurve, liveFigures(onCurve, { window: "1h" }), "1h", NOW), null, "a curve's quiet hour is not a pool's zero");
  assert.equal(windowHasTrades(onPool, liveFigures(onPool, { window: "1h" }), "1h", NOW), false, "the pool's own hour counted nothing");
});

test("lane: a rank-only row reads its market from the one rule the figures use", () => {
  const ranked = (over: Record<string, unknown>) => ({ coin_type: "0xr::c::C", symbol: "R", name: "r coin", icon_url: null, presale_id: null, ...over }) as unknown as Parameters<typeof rankedHomeColumn>[0];
  // A Blast curve coin carries the source lifecycle "migrated" from birth, so reading that alone
  // filed a coin still filling its curve under Graduated.
  assert.equal(rankedHomeColumn(ranked({ lifecycle: "migrated", venue: "blast_curve" })), "new");
  // A sale names the venue it will migrate to while it is still raising, so reading the venue
  // alone files an open sale under Graduated.
  assert.equal(rankedHomeColumn(ranked({ presale_id: "0xsale", lifecycle: "open", venue: "cetus" })), "new");
  assert.equal(rankedHomeColumn(ranked({ presale_id: "0xsale", lifecycle: "funded", venue: "bluefin" })), "new");
  // Migrated, and off the curve: a real market, whichever venue holds it.
  assert.equal(rankedHomeColumn(ranked({ lifecycle: "migrated", venue: "cetus" })), "graduated");
  assert.equal(rankedHomeColumn(ranked({ presale_id: "0xsale", lifecycle: "migrated", venue: "aftermath" })), "graduated");
  // No sale of its own on a pool venue is a coin that was never a Blast launch, and its pool is
  // real whatever its lifecycle reads. This is the one shape where the lane follows `isDexMarket`
  // rather than the lifecycle, so it pins the delegation.
  assert.equal(rankedHomeColumn(ranked({ lifecycle: "live", venue: "cetus" })), "graduated");
  // A rank row carries no curve, so `blast_curve` is the only thing that can say the curve is still
  // its market. The figures read the same row the same way (`trackedTrades`).
  assert.equal(rankedHomeColumn(ranked({ lifecycle: "live", venue: "blast_curve" })), "new");
});

test("weight marks the top of a lane: twice the lane median, or holders arriving fast", () => {
  // Median of the traded coins ($10, $20, $30, $90) is $25: only $90 clears $50. A whale does not
  // move the median, untraded coins are ignored, and a lane of one never highlights itself.
  assert.deepEqual(standoutValues(["10", "20", "30", "90", null, "0"]), [false, false, false, true, false, false]);
  assert.deepEqual(standoutValues([5000]), [false]);
  assert.deepEqual(standoutValues([-900, 10, 20, 90]), [false, false, false, true], "a fall never stands out");
  assert.deepEqual(standoutValues([1, 1, 1, 2, 40], 10), [false, false, false, false, true], "below the minimum stays white");
  assert.equal(fastHolderGrowth(40, { count: 3, expiresAtMs: 0 }), true);
  assert.equal(fastHolderGrowth(3200, { count: 3, expiresAtMs: 0 }), false, "3 new holders on 3.2K is not fast");
  assert.equal(fastHolderGrowth(10, { count: 2, expiresAtMs: 0 }), false, "fewer than 3 is noise");
  assert.equal(fastHolderGrowth(2, { count: 3, expiresAtMs: 0 }), false, "under 10 holders stays white");
});

test("emphasis is a rule of every Home list: Trending and Following mark their own top rows", () => {
  const caps = ["10000.00", "12000.00", "11000.00", "90000.00"];
  const rows = caps.map((cap, index) => coin(`k${index}`, { market_cap_usd: cap }));
  // A ranked-only row (details on the way) has no figures to compare, so it neither gets nor shifts a standout.
  const ranked = { coin_type: "0xr::c::C", presale_id: null, symbol: "R", name: "r", market_cap_usd: "9000000.00" };
  const standouts = listStandouts([ranked as unknown as AppHomeCoin, ...rows.toReversed()], (row) => liveFigures(row));
  assert.equal(standouts.size, 4);
  assert.equal(standouts.has(homeCoinKey(ranked as unknown as AppHomeCoin)), false);
  assert.deepEqual(rows.map((row) => standouts.get(homeCoinKey(row))?.marketCap), [false, false, false, true]);
  // Its ticker is known, so both coins of one ticker say their names from the first draw.
  const twin = { ...ranked, coin_type: "0xq::c::C", symbol: rows[0]!.symbol.toLowerCase() } as unknown as AppHomeCoin;
  const named = listStandouts([twin, ...rows], (row) => liveFigures(row));
  assert.deepEqual([twin, ...rows].map((row) => named.get(homeCoinKey(row))?.sharesTicker), [true, true, undefined, undefined, undefined]);
  assert.equal(named.get(homeCoinKey(rows[3]!))?.marketCap, true);
});

test("pink change follows the move the row shows: Trending's timeframe picker, not the day figure", () => {
  const moves = [1_000, 1_200, 1_100, 3_000];
  const rows = moves.map((bps, index) => coin(`m${index}`, { change_24h_bps: bps }));
  const byDay = listStandouts(rows, (row) => liveFigures(row));
  assert.deepEqual(rows.map((row) => byDay.get(homeCoinKey(row))?.change), [false, false, false, true]);
  // The timeframe has no move for the day's leader, so its cell is empty and nothing ranks it.
  const shown = listStandouts(rows, (row) => liveFigures(row), (row, figures) => (row === rows[3] ? null : figures.changeBps));
  assert.deepEqual(rows.map((row) => shown.get(homeCoinKey(row))?.change), [false, false, false, false]);
});

test("one buy or sell reads singular, in the label and on the row", () => {
  assert.equal(tradeSidesLabel({ buys: 1, sells: 1 }, "1m"), "1 buy and 1 sell in the last 1 minute");
  assert.equal(tradeSidesLabel({ buys: 1_204, sells: 0 }, "5m"), "1,204 buys and 0 sells in the last 5 minutes");
  assert.deepEqual(["1", "2", "1.2K"].map((text) => countNoun(text, "buy", "buys")), ["buy", "buys", "buys"]);
});

test("view: a presale raising now is tagged with its raise in the raise coin and fills as progress until it trades", () => {
  const sale = { start_ms: NOW - 3_600_000, end_ms: NOW + 3_600_000, raise_target: "100000000000", raised: "73100000000", participants: 41 };
  const sui = coin("tide", { presale_id: "0xs", curve: null, lifecycle: "open", progress_bps: 7_310, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, sale });
  assert.deepEqual(saleRaise(sui, NOW), { raised: "73\u00a0SUI", target: "100\u00a0SUI", backers: 41, clock: "1h left" });
  const usdc = coin("kelp", { presale_id: "0xu", curve: null, lifecycle: "open", quote: { type: "0xu::usdc::USDC", symbol: "USDC", decimals: 6 }, sale: { ...sale, raise_target: "10000000000", raised: "7300000000" } });
  assert.deepEqual(saleRaise(usdc, NOW), { raised: "$7.3K", target: "$10K", backers: 41, clock: "1h left" }, "USDC reads in dollars");
  const near = (row: typeof sui, raised: string, raise_target: string) => { const shown = saleRaise({ ...row, sale: { ...sale, raised, raise_target } }, NOW)!; return [shown.raised, shown.target]; };
  assert.deepEqual(near(sui, "99970000000000", "100000000000000"), ["99.9K\u00a0SUI", "100K\u00a0SUI"], "just short of its target never reads as there");
  assert.deepEqual(near(usdc, "99970000000", "100000000000"), ["$99.9K", "$100K"]);
  assert.deepEqual([saleRaise({ ...sui, allowlisted: true }, NOW)?.allowlisted, saleRaise({ ...sui, allowlisted: false }, NOW)?.allowlisted], [true, false]);
  assert.equal(saleRaise(coin("c"), NOW), null, "a curve coin is no presale");
  assert.equal(saleRaise({ ...sui, lifecycle: "migrated" }, NOW), null, "a migrated sale is a coin");

  const clock = (over: Partial<typeof sale>, lifecycle = "open") => saleRaise({ ...sui, lifecycle, sale: { ...sale, ...over } }, NOW)?.clock;
  const day = 86_400_000;
  assert.deepEqual([clock({ end_ms: NOW + 11.9 * day }), clock({ end_ms: NOW + 59_000 }), clock({ start_ms: NOW + 3.5 * 3_600_000, end_ms: NOW + day })],
    ["11d left", "<1m left", "Opens in 3h"]);
  assert.deepEqual([clock({ end_ms: NOW }), clock({ end_ms: NOW, raised: sale.raise_target }), clock({}, "funded")], ["Ended", "Funded", "Funded"]);
  assert.deepEqual([clock({ start_ms: 0, end_ms: 0 }, "pending"), clock({ start_ms: NOW + 2 * day, end_ms: NOW + 3 * day }, "pending"), clock({}, "cancelled")], ["Upcoming", "Opens in 2d", "Cancelled"]);

  const bonding = homeCoinView(sui, liveFigures(sui), { column: "graduating", hot: false, nowMs: NOW });
  assert.equal(bonding.activity, undefined, "commits are not volume or trades");
  assert.equal(bonding.presale?.raised, "73\u00a0SUI");
  assert.equal(bonding.progress, 73.1, "the fill is the row's progress");
  const graduated = homeCoinView(sui, liveFigures(sui), { column: "graduated", hot: false, nowMs: NOW });
  assert.equal(graduated.presale, undefined, "Graduated rows are coins, with no tag");
  assert.equal(graduated.progress, null);
});

test("a sparse history draws its observed prices, then its last trades, then its known move, then a level line; a presale raising draws none", () => {
  const ctx = { column: "graduating", hot: false, nowMs: NOW } as const;
  const draw = (row: AppHomeCoin) => homeCoinView(row, liveFigures(row), ctx).spark;
  const base = coin("a", { price_as_of_ms: NOW, change_24h_from_ms: NOW - 2_000,
    live_inputs: { open_24h_usd: "0.000018", baselines_until_ms: NOW + 30_000 } });
  assert.deepEqual(draw(base), [0.000018, 0.00002]);
  assert.deepEqual(draw({ ...base, change_24h_from_ms: NOW }), [10_000, 10_180], "a baseline from now is no start, so the +1.8% beside it is the line");
  assert.deepEqual(draw(coin("a", { live_inputs: { open_24h_usd: "0.000018", baselines_until_ms: NOW } })), [10_000, 10_180], "nor is an expired one");
  const bare = coin("a", { change_24h_bps: null });
  assert.deepEqual(draw(bare), [10_000, 10_000], "no prices, trades or move: level");
  const hour = homeCoinView(bare, { ...liveFigures(bare, { window: "1h" }), changeWindow: "1h", changeBps: -250 }, ctx);
  assert.equal(hour.sparkSeries, undefined, "a percentage-only slope has no live endpoint");
  assert.deepEqual([hour.spark, hour.sparkPeriod, hour.sparkTrend], [[10_000, 9_750], "1h", "down"], "over the move's own window, in its colour");
  assert.deepEqual(draw(coin("a", { past_line: { from_ms: NOW - 3_600_000, closes_bps: [8_000, 10_000] } })), [8_000, 10_000, 10_000]);
  const sale = { start_ms: NOW - 3_600_000, end_ms: NOW + 3_600_000, raise_target: "100000000000", raised: "73000000000", participants: 41 };
  assert.equal(draw(coin("tide", { presale_id: "0xs", curve: null, lifecycle: "open", quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, sale })), undefined);
});

test("Trending keeps the pool's daily comparison beside a quiet minute without inventing a minute move", () => {
  const base = coin("pool");
  const ctx = { column: "graduated", hot: false, nowMs: NOW } as const;
  const row: AppHomeCoin = {
    ...base, venue: "cetus", lifecycle: "migrated", curve: null, last_trade_ms: null,
    launched_ms: NOW - 2 * 86_400_000, progress_bps: null,
    activity: { ...base.activity, window: "1m", from_ms: NOW - 60_000, buyers: 0, sellers: 0, events: 0, participants: 0 },
    dex_swaps: { scope: "cetus_bluefin", count: 0, market_checkpoint: 50, to_ms: NOW },
  };
  const figures = liveFigures(row, { window: "1m", nowMs: NOW });
  const other = liveFigures(row, { window: "24h", nowMs: NOW });
  const card = homeCoinView(row, figures, ctx);
  const table = trendingRow({ row, coin: card, figures, other, timeframe: "1m", rank: 1, quickBuy: null, busy: false, nowMs: NOW });
  assert.equal(table.c1?.note, "No trades in the last 1 minute");
  assert.ok(table.c2);
  assert.equal(table.c2.text, "+1.8%");
  assert.equal(card.change?.text, table.c2.text);
  assert.equal(card.changePeriod, "24 hours");
  assert.equal(windowMove(row, figures, "1m", NOW), null);
  assert.equal(windowHasTrades(row, other, "24h", NOW), null);
  assert.equal(windowMove(row, { ...other, changeBps: null }, "24h", NOW), null);
  assert.equal(windowMove(row, { ...other, changeBps: 0 }, "24h", NOW), 0);
  const quietDay: AppHomeCoin = { ...row, activity: { ...row.activity, window: "24h", from_ms: NOW - 86_400_000 } };
  assert.equal(windowMove(quietDay, liveFigures(quietDay), "24h", NOW), null);
});

test("Home checks a coin our list or the server verified, and not a coin launched with a listed ticker", (t) => {
  t.after(() => installCoinCatalog(withSitePictures(LISTED_COIN_ROWS)));
  installCoinCatalog(withSitePictures(LISTED_COIN_ROWS.map((row) => (row.symbol === "LEAF" ? { ...row, verified_team: true } : row))));
  const checked = (over: Partial<Record<keyof AppHomeCoin, unknown>>) => {
    const row = coin("a", over);
    return homeCoinView(row, liveFigures(row), { column: "graduated", hot: false, nowMs: NOW }).verified;
  };
  assert.equal(checked({ coin_type: listedType("LEAF") }), true);
  assert.equal(checked({ coin_type: `0x${"5a".repeat(32)}::leaf::LEAF`, symbol: "LEAF" }), false);
  assert.equal(checked({ verified_team: true }), true);
});

test("a row whose data only got newer is not drawn; its age, price, sale clock and buy still are", () => {
  const quick = { amount: "1", pay: "sui", slippageBps: 100 } as Parameters<typeof rowBuy>[1];
  const drawnAt = (row: AppHomeCoin, nowMs: number, held = "9000000000") => ({
    row, nowMs, column: "new" as const, hot: false, figures: liveFigures(row, { nowMs }), buy: rowBuy(row, quick, nowMs, true, { sui: held, usdc: "0" }),
  });
  const old = coin("a", { launched_ms: NOW - 3 * 3_600_000 });
  const read = { ...old, price_as_of_ms: NOW, holders_as_of_ms: NOW, activity: { ...old.activity, to_ms: NOW + 30_000 } } as AppHomeCoin;
  assert.ok(sameWrittenRow(drawnAt(old, NOW), drawnAt(read, NOW + 30_000)), "newer times");
  assert.ok(!sameRow(drawnAt(old, NOW), drawnAt(read, NOW + 30_000)), "the data itself did change");
  assert.ok(!sameWrittenRow(drawnAt(old, NOW), drawnAt(old, NOW + 3_600_000)), "3h is 4h");
  assert.ok(!sameWrittenRow(drawnAt(old, NOW), drawnAt({ ...old, price_usd: "0.00003", market_cap_usd: "30000.00" } as AppHomeCoin, NOW)), "a new price");
  assert.ok(!sameWrittenRow(drawnAt(old, NOW), drawnAt({ ...old, links: { ...old.links, website: "https://a.com" } } as AppHomeCoin, NOW)), "a new link");
  assert.ok(!sameWrittenRow(drawnAt(old, NOW), drawnAt(old, NOW, "1")), "the wallet can no longer pay");
  const raising = coin("b", { presale_id: "0xb", curve: null, lifecycle: "open", quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 },
    sale: { start_ms: NOW - 60_000, end_ms: NOW + 3 * 3_600_000 + 10_000, raised: "1000000000", raise_target: "9000000000", participants: 2 } });
  assert.ok(sameWrittenRow(drawnAt(raising, NOW), drawnAt(raising, NOW + 1_000)), "still 3h left");
  assert.ok(!sameWrittenRow(drawnAt(raising, NOW), drawnAt(raising, NOW + 30_000)), "2h left");
});

const idle = { scope: "pool", window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [] };
const quietCurve = (over: Partial<Record<keyof AppHomeCoin, unknown>> = {}) => coin("9", {
  venue: "blast_curve", lifecycle: "live", launched_ms: NOW - 40 * 86_400_000, last_trade_ms: NOW - 3 * 86_400_000, activity: idle, ...over,
});
const viewOf = (row: AppHomeCoin, column: "new" | "graduated" = "new") => homeCoinView(row, liveFigures(row), { column, hot: false, nowMs: NOW });

test("a coin nobody traded for a day shows its last real trade where its volume would be, and no change", () => {
  const at_ms = NOW - 3 * 86_400_000;
  const view = viewOf(quietCurve({ last_trade: { side: "buy", usd: "12.40", at_ms } }));
  assert.equal(view.change, null);
  assert.deepEqual(view.activity?.lastTrade, { side: "buy", usd: "$12.40", age: "3d", label: "Last trade: a buy of $12.40 3d ago" });
  assert.match(rowLabel(view, true), /Last trade: a buy of \$12\.40 3d ago/);
  assert.equal(viewOf(quietCurve({ last_trade: { side: "sell", usd: null, at_ms } })).activity?.lastTrade?.side, "sell", "a trade nobody priced keeps its side");
  const older = { side: "sell", usd: "9.00", at_ms: at_ms - 3_600_000 };
  assert.deepEqual(viewOf(quietCurve({ last_trade: older })).activity?.lastTrade, { side: null, usd: null, age: "3d ago", label: "Last trade: a trade 3d ago" }, "a newer trade than the one described keeps its time alone");
  assert.equal(viewOf(quietCurve()).activity?.lastTrade?.age, "3d ago", "an older server sends the time alone");
  assert.equal(viewOf(coin("9", { venue: "blast_curve", last_trade: { side: "buy", usd: "12.40", at_ms: NOW - 60_000 } })).activity?.lastTrade, undefined, "a coin that trades shows its volume");
  const small = quietCurve({ last_trade: { side: "buy", usd: "12.40", at_ms } });
  const figures = liveFigures(small);
  const { activity } = homeCoinView(small, { ...figures, volume: { ...figures.volume, text: "$3.20" } }, { column: "new", hot: false, nowMs: NOW });
  assert.deepEqual([figures.quiet, activity?.lastTrade, activity?.volume.text], [true, undefined, "$3.20"], "trades too small for the trade time still make a volume, on rows and cards alike");
});

test("a graduated coin never calls a trade from its bonding curve its last one", () => {
  const pool = { venue: "cetus", lifecycle: "migrated", curve: null, dex_swaps: { count: 0, to_ms: NOW, scope: "cetus_bluefin", market_checkpoint: 1 } };
  assert.equal(viewOf(quietCurve(pool), "graduated").activity?.lastTrade, undefined);
  const swap = { side: null, usd: "31.40", at_ms: NOW - 2 * 86_400_000 };
  assert.equal(viewOf(quietCurve({ ...pool, last_trade: swap }), "graduated").activity?.lastTrade?.label, "Last trade: a trade of $31.40 2d ago");
});

test("a market cap with almost no money behind it is marked with that money", () => {
  const brrr = { market_cap_usd: "3040000.00", curve_liquidity: { usd: "77.90" } };
  assert.equal(viewOf(quietCurve(brrr)).thinCap, "Only $77 is behind this market cap");
  assert.match(rowLabel(viewOf(quietCurve(brrr)), true), /Only \$77 is behind this market cap/);
  assert.equal(viewOf(quietCurve({ ...brrr, curve_liquidity: { usd: "1000.00" } })).thinCap, undefined);
  assert.equal(viewOf(quietCurve({ ...brrr, curve_liquidity: undefined })).thinCap, undefined, "unknown money marks nothing");
  assert.equal(viewOf(quietCurve({ ...brrr, market_cap_usd: "4400.00" })).thinCap, undefined, "a young coin has a small cap over a small pool");
});

test("a market cap stays marked when its last money leaves, and never with money that already left", () => {
  const none = "Almost no money is behind this market cap";
  const brrr = quietCurve({ market_cap_usd: "3040000.00", curve_liquidity: { usd: "77.90" } });
  const live = (row: AppHomeCoin, liquidityUsd: number | null) => {
    const figures = liveFigures(row);
    return homeCoinView(row, { ...figures, health: { ...figures.health, liquidityUsd } }, { column: "new", hot: false, nowMs: NOW }).thinCap;
  };
  assert.equal(viewOf({ ...brrr, curve_liquidity: { usd: "0" } } as AppHomeCoin).thinCap, none);
  assert.equal(live(brrr, 0), none, "the feed saw the last of it leave");
  assert.equal(live(brrr, 12), "Only $12 is behind this market cap");
  assert.equal(live(brrr, null), undefined, "the feed says it graduated: the curve's old money is not the pool's");
  const pool = { venue: "cetus", lifecycle: "migrated", curve: null, pool_key: "cetus:1", pool_liquidity: { pool_key: "cetus:1", usd: "0.00" } };
  assert.equal(viewOf(quietCurve({ ...pool, market_cap_usd: "3040000.00", curve_liquidity: { usd: "77.90" } }), "graduated").thinCap, none);
});

test("a later read's money replaces what the feed last saw in the curve, and an earlier read's never does", () => {
  const base = quietCurve({ quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 } });
  const seen = laneStat({ ...homeLaneCoinOf(base, 0, "24h", NOW).s!, l: "live", k: 5, t: NOW - 60_000, m: null, lq: "0", lqt: NOW - 60_000 });
  const marked = (to_ms: number, usd: string, stat = seen) => {
    const row = quietCurve({ market_cap_usd: "3040000.00", curve_liquidity: { usd } });
    const read = { ...row, activity: { ...row.activity, to_ms } } as AppHomeCoin;
    return homeCoinView(read, liveFigures(read, { stat: stat! }), { column: "new", hot: false, nowMs: NOW }).thinCap;
  };
  assert.equal(marked(NOW, "5000.00"), undefined, "money came in after the feed's zero");
  assert.equal(marked(NOW - 120_000, "5000.00"), "Almost no money is behind this market cap", "the feed saw it leave after the read");
  // An update that only carries the market keeps the zero, and the zero keeps its own time.
  const market = { ...homeLaneCoinOf(base, 0, "24h", NOW).s!, l: "live" as const, k: 5, t: NOW - 60_000, m: null };
  const zero = { ...market, lq: "0", lqt: NOW - 60_000 };
  // A feed that does not date the amount sent it in the update itself, so it is as old as that update.
  for (const amount of [zero, { ...market, lq: "0" }]) {
    assert.equal(marked(NOW - 120_000, "5000.00", laneStat(amount)), "Almost no money is behind this market cap", "a live drop shows at once");
    const later = laneStat(mergeHomeLaneStat(amount, { ...market, k: 6, t: NOW - 1_000 }));
    assert.equal(marked(NOW - 30_000, "5000.00", later), undefined, "the read saw the money after the zero did");
    assert.equal(marked(NOW - 120_000, "5000.00", later), "Almost no money is behind this market cap");
  }
});
