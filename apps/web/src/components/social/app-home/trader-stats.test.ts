import assert from "node:assert/strict";
import test from "node:test";

import type { CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { homeLaneStatSchema } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { CARD_STAT_KEYS, shareText, shownStats, statLabel, TOP10_SERVICES_WORD } from "#web/components/blast-ui/blocks/home/coin-stats.ts";

import { laneStat, mergeStat } from "./app-home-live.ts";
import { liveFigures, type LiveFigures } from "./app-home-model.ts";
import { rankFigure } from "./desktop/trending-rows.ts";
import { shownTrendingSort, trendingRows } from "./phone-home-model.ts";
import { homeCoinView, neverTraded, windowTrades } from "./home-coin-view.ts";
import { coinStatsOf, traderHealthOf, type TraderHealth } from "./trader-stats.ts";
import { TRADER_STATS_HOLD_MS } from "../coin-home/market-refresh.ts";

const NOW = 1_800_000_000_000;
const WALLET = `0x3f2a${"0".repeat(56)}9c1d`;

function coin(key: string, over: Partial<Record<keyof AppHomeCoin, unknown>> = {}): AppHomeCoin {
  return {
    presale_id: null, coin_type: `0x${key}::c::C`, symbol: key.toUpperCase(), name: `${key} coin`, decimals: 9, icon_url: null,
    market_cap_usd: "20000.00", volume_usd: "0.00", holders: 20, holders_as_of_ms: NOW - 60_000,
    curve: { lifecycle: "live", progress_bps: 5_000, quote_remaining: "1" }, progress_bps: 5_000, known_deployer: false, launched_ms: NOW - 120_000, last_trade_ms: null,
    price_usd: "0.00002", price_as_of_ms: NOW - 60_000, change_24h_bps: 180, spark: [], verified_team: false,
    links: { x: null, website: null, telegram: null }, live_inputs: { circulating_supply: "1000000000000000000" },
    activity: { scope: "pool", window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [] },
    ...over,
  } as unknown as AppHomeCoin;
}

const creator = (over: Partial<NonNullable<AppHomeCoin["creator"]>> = {}) => ({
  address: WALLET, callsign: null, x_handle: null, avatar_url: null, x_followers: null, launches: 0, graduated: 0, ...over,
});

type Case = Readonly<{ row: AppHomeCoin; tape?: Readonly<{ buys: number; sells: number }>; dex?: Readonly<{ count: number; buys: number; sells: number }>; health?: TraderHealth }>;

function view({ row, tape, dex, health }: Case, column: "new" | "graduated" = "new") {
  const base = liveFigures(row);
  const figures: LiveFigures = {
    ...base,
    ...(tape ? { tapeTrades: { ...tape, atMs: NOW } } : {}),
    ...(dex ? { dexTrades: dex.count, dexAsOfMs: NOW, dexTradeSides: { buys: dex.buys, sells: dex.sells } } : {}),
    ...(health ? { health } : {}),
  };
  return { view: homeCoinView(row, figures, { column, hot: false, nowMs: NOW }), figures };
}

const shown = (stats: Parameters<typeof shownStats>[0]) => Object.fromEntries(shownStats(stats).map(([key, stat]) => [key, stat.text]));
const statsOf = (entry: ReturnType<typeof view>) => entry.view.stats ?? {};

test("trader stats: the eight fixture cases show what they have and nothing else", () => {
  const fresh = view({ row: coin("frog", { creator: creator({ x_handle: "frogdad", x_followers: 312 }) }) });
  assert.deepEqual(shown(fresh.view.stats), {}, "new coin: no trades, no shares, no zeros");
  assert.deepEqual(fresh.view.creator && [fresh.view.creator.name, fresh.view.creator.say], ["@frogdad", "by @frogdad, 312 followers"], "no earlier launches says none");

  const busy = view({
    row: coin("shibs", { pro_traders: 7, creator: creator({ x_handle: "shibmaxi", x_followers: 48_000, launches: 4, graduated: 1 }) }),
    tape: { buys: 3_000, sells: 1_100 },
    health: { top10Bps: 2_200, devBps: 300, netUsd: 18_000, sniperBps: 400, insiderBps: 100, bundledBps: 200, feesUsd: 1_800 },
  });
  assert.deepEqual(shown(statsOf(busy)), {
    tx: "4,100", net: "+$18K", top10: "22%", dev: "3%", snipers: "4%", insiders: "1%", bundled: "2%", fees: "$1.8K", pros: "7",
  });
  assert.equal(statsOf(busy).net?.tone, "up");
  assert.match(statsOf(busy).tx?.say ?? "", /4,100 trades in the last 24 hours: 3,000 buys, 1,100 sells/);
  assert.equal(busy.view.creator?.say, "by @shibmaxi, 48K followers, earlier 4 launches, 1 graduated");
  assert.deepEqual(shownStats(busy.view.stats, CARD_STAT_KEYS).map(([key]) => key), ["tx", "net", "top10", "dev"], "the card's four, in order");

  const quiet = view({ row: coin("ottr"), tape: { buys: 2, sells: 1 }, health: { netUsd: -120, top10Bps: 4_100, devBps: 900 } });
  assert.deepEqual(shown(statsOf(quiet)), { tx: "3", net: "−$120", top10: "41%", dev: "9%" });
  assert.equal(statsOf(quiet).net?.tone, "down");

  const graduated = view({
    row: coin("bcat", { pool_key: "cetus:0xpool", pool_liquidity: { pool_key: "cetus:0xpool", usd: "310000" }, pro_traders: 23 }),
    dex: { count: 2_200, buys: 1_400, sells: 800 }, health: { top10Bps: 1_500, devBps: null, netUsd: 41_000 },
  }, "graduated");
  assert.deepEqual(shown(statsOf(graduated)), { tx: "2,200", net: "+$41K", top10: "15%", liq: "$310K", pros: "23" }, "no dev figure, no dev item");

  // Trending's read names no pool of its own; a quiet curve shows the read's paid-in money until a frame brings its own.
  const listed = view({ row: coin("lofi", { pool_key: null, pool_liquidity: { pool_key: "cetus:0xpool", usd: "24000" } }) });
  assert.equal(statsOf(listed).liq?.text, "$24K");
  // The read calls a filling curve "migrated" too (it has a market): its own curve says it still fills.
  const curve = coin("kai", { lifecycle: "migrated", curve_liquidity: { usd: "2100.00" } });
  assert.equal(statsOf(view({ row: curve })).liq?.text, "$2.1K");
  assert.equal(statsOf(view({ row: curve, health: { liquidityUsd: 2_600 } })).liq?.text, "$2.6K");
  const closed = { ...curve, curve: { lifecycle: "migrated" as const, progress_bps: 10_000, quote_remaining: "0" } };
  assert.equal(statsOf(view({ row: closed, health: { liquidityUsd: 2_600 } })).liq, undefined, "the curve's money left with graduation");

  const plain = view({ row: coin("plain", { creator: creator() }), tape: { buys: 200, sells: 12 }, health: { devBps: 500 } });
  assert.deepEqual(plain.view.creator && { name: plain.view.creator.name, named: plain.view.creator.named, address: plain.view.creator.address },
    { name: "0x3f2a…9c1d", named: false, address: WALLET }, "no X and no callsign: the short wallet, copied whole");
  assert.equal(view({ row: coin("call", { creator: creator({ callsign: "rocketman" }) }) }).view.creator?.name, "rocketman");
  assert.equal(view({ row: coin("anon", { creator: null }) }).view.creator, undefined, "unknown creator: no line");
  const madeFor = { x_handle: "frogdad", x_followers: 48_000, launches: 2, graduated: 1 };
  const forX = view({ row: coin("forx", { creator: null, made_for: madeFor }) }).view.creator;
  assert.deepEqual(forX && { name: forX.name, madeFor: forX.madeFor, named: forX.named, address: forX.address, say: forX.say },
    { name: "@frogdad", madeFor: true, named: true, address: undefined,
      say: "for @frogdad, 48K followers, earlier 2 launches, 1 graduated" }, "launched for an X account: \"for @handle\", never a wallet");
  assert.equal(view({ row: coin("claimed", { creator: creator({ x_handle: "frogdad" }), made_for: madeFor }) }).view.creator?.madeFor, undefined,
    "after the claim the wallet creator wins");

  const sold = view({ row: coin("radar"), tape: { buys: 300, sells: 340 }, health: { devSold: true, devBps: 0, sniperBps: 600 } });
  assert.equal(statsOf(sold).dev?.text, "Dev sold");
  assert.equal(statsOf(sold).dev?.sold, true);

  const snipers = view({ row: coin("fast"), tape: { buys: 600, sells: 303 }, health: { sniperBps: 3_800, bundledBps: 1_100, insiderBps: 700 } });
  assert.deepEqual(shown(statsOf(snipers)), { tx: "903", snipers: "38%", insiders: "7%", bundled: "11%" }, "risk shares in plain numbers");
  assert.equal(statsOf(snipers).snipers?.tone, undefined, "risk shares stay neutral");

  const long = view({
    row: coin("superlongtickerx", { name: "Extraordinarily Long Coin Name Of The Century", creator: creator({ x_handle: "averylonghandle", x_followers: 1_240_000, launches: 28, graduated: 11 }) }),
    tape: { buys: 9_000, sells: 3_000 }, health: { devBps: 5, netUsd: 412_000 },
  });
  assert.deepEqual(shown(statsOf(long)), { tx: "12K", net: "+$412K", dev: "<0.1%" }, "a tiny share is <0.1%, never 0%");
  assert.match(long.view.creator?.say ?? "", /, 1\.2M followers, /);
  assert.equal(view({ row: coin("one", { creator: creator({ x_handle: "solo", x_followers: 1, launches: 1 }) }) }).view.creator?.say, "by @solo, 1 follower, earlier 1 launch");
  assert.equal(view({ row: coin("one", { creator: creator({ x_handle: "solo", x_followers: 1 }) }) }).view.creator?.say, "by @solo, 1 follower");
});

test("trader stats: First buy is a lifetime fact, and TX holds when the tape lapses", () => {
  const untouched = coin("zero", { holders: 0, progress_bps: 0, curve: { lifecycle: "live", progress_bps: 0, quote_remaining: "1" } });
  const fresh = view({ row: untouched });
  assert.equal(neverTraded(untouched, fresh.figures), true);
  assert.equal(fresh.view.activity?.firstBuy, true);
  assert.deepEqual(shown(fresh.view.stats), {}, "an untraded coin shows no zeros");

  const quietNow = coin("calm", { last_trade_ms: NOW - 3_600_000, activity: { ...untouched.activity, window: "24h", events: 14 } });
  assert.equal(neverTraded(quietNow, liveFigures(quietNow)), false, "a coin that traded once never turns back into First buy");
  assert.deepEqual(windowTrades(quietNow, liveFigures(quietNow), "24h"), { total: 14 }, "tape lapsed: the read's tracked count");
  assert.deepEqual(windowTrades(quietNow, { ...liveFigures(quietNow), tapeTrades: { buys: 9, sells: 6, atMs: NOW } }, "24h"), { total: 15, buys: 9, sells: 6 });
});

test("trader stats: a share reads as nothing only for nothing, and never rounds up to a milestone", () => {
  assert.equal(shareText(null), null, "unknown draws nothing");
  assert.equal(shareText(-4), null, "and so does a negative, which is not a quantity this can mean");
  // An exact zero is a figure and is drawn. A blank says "we do not know", which is a different
  // and worse claim than "none" -- and no snipers is good news a trader wants to see.
  assert.equal(shareText(0), "0%");
  assert.equal(shareText(9), "<0.1%");
  assert.equal(shareText(10), "0.1%");
  assert.equal(shareText(450), "4.5%");
  assert.equal(shareText(400), "4%");
  assert.equal(shareText(9_996), "99%");
});

test("trader stats: with no feed health, every health stat hides", () => {
  assert.deepEqual(traderHealthOf(undefined, "1h", NOW), {});
  const row = coin("a");
  assert.deepEqual(liveFigures(row).health, {});
  assert.deepEqual(shown(homeCoinView(row, liveFigures(row), { column: "new", hot: false, nowMs: NOW }).stats), {});
  const held = laneStat(homeLaneStatSchema.parse({ k: 5, t: NOW, l: "live", m: "1000", c: 0, h: 20, p: 100, w: {}, dw: [0, true], t10: 2_200, sn: 400, ib: 100, bb: 200, fl: { "1h": [3, 1, "120.5"] }, flt: NOW }));
  assert.ok(held);
  const stale = coinStatsOf({}, { window: "1h", health: traderHealthOf(held, "1h", NOW, true) });
  for (const key of ["net", "top10", "dev", "snipers", "insiders", "bundled"] as const) {
    assert.equal(stale[key]?.old, true, `${key} says old while the feed is not live`);
  }
  assert.equal(stale.dev?.text, "Dev sold");
});

test("trader stats: a List header sort puts rows with no value last, and a sold dev as the riskiest", () => {
  const rows = [
    view({ row: coin("a"), health: { top10Bps: 200, devBps: 300 } }),
    view({ row: coin("b") }),
    view({ row: coin("c"), health: { top10Bps: 3_800, devSold: true, devBps: 0 } }),
    view({ row: coin("d"), health: { netUsd: -50, devBps: 9_000 } }),
  ];
  const figures = new Map(rows.map((entry) => [entry.view.symbol, entry]));
  const order = (sort: string) => trendingRows(["A", "B", "C", "D"], sort, (symbol, by) => {
    const entry = figures.get(symbol)!;
    return rankFigure(coin(symbol.toLowerCase()), entry.figures, by, "24h", NOW);
  }).join("");
  assert.equal(order("top10"), "CABD");
  assert.equal(order("net"), "DABC", "only D has a net; the rest keep the read's order");
  assert.equal(order("dev"), "CDAB", "Dev sold outranks any share");
});

test("trader stats: a lane wire frame reaches the card's stats", () => {
  const wire = homeLaneStatSchema.parse({
    k: 7, t: NOW, l: "live", m: "20000", c: 120, h: 40, p: 5_000, w: { "1h": ["900", 120] },
    dw: [300, false], t10: 2_200, sn: 400, ib: 100, bb: 200, lq: "4100.5", fe: "8.25",
    fl: { "1h": [3, 1, "-20.00"], "24h": [9, 4, "310.10"] }, flt: NOW - 60_000,
  });
  const stat = laneStat(wire);
  assert.ok(stat);
  const stats = coinStatsOf({ pro_traders: 2 }, { window: "1h", health: traderHealthOf(stat, "1h", NOW) });
  assert.equal(stats.net?.text, "−$20");
  assert.equal(stats.net?.tone, "down");
  assert.equal(stats.top10?.text, "22%");
  assert.equal(stats.dev?.text, "3%");
  assert.equal(stats.snipers?.text, "4%");
  assert.equal(stats.insiders?.text, "1%");
  assert.equal(stats.bundled?.text, "2%");
  assert.equal(stats.fees?.text, "$8.25");
  assert.match(stats.liq?.say ?? "", /Real money in the bonding curve/);
  assert.equal(stats.pros?.say, "2 top traders hold it");
  assert.equal(traderHealthOf(stat, "24h", NOW).netUsd, 310.1, "net is per window");
  assert.equal(traderHealthOf(stat, "1h", NOW + 3_600_000).netUsd, null, "a window past its count hides its net");
  assert.equal(traderHealthOf(stat, "24h", NOW + 3_600_000).netUsd, 310.1, "a longer window still holds");
  const nulls = laneStat(homeLaneStatSchema.parse({ k: 8, t: NOW, l: "live", m: "1", c: 0, h: 1, p: 1, w: {}, t10: null, fe: null }));
  assert.ok(nulls);
  const empty = coinStatsOf({}, { window: "1h", health: traderHealthOf(nulls, "1h", NOW) });
  assert.equal(empty.top10, undefined, "a null share shows nothing");
  assert.equal(empty.fees, undefined);
  const paidIn = (l: string) => {
    const frame = laneStat(homeLaneStatSchema.parse({ k: 9, t: NOW, l, m: "1", c: 0, h: 1, p: 1, w: {} }));
    assert.ok(frame);
    return coinStatsOf({}, { window: "1h", health: traderHealthOf(frame, "1h", NOW), curveUsd: 2_100 }).liq?.text;
  };
  assert.deepEqual([paidIn("live"), paidIn("migrated")], ["$2.1K", undefined], "a graduation on the feed takes the read's curve money away");
  assert.equal(traderHealthOf(nulls, "1h", NOW).sniperBps, undefined, "a key the feed has not sent stays absent");
});

test("trader stats: the read's last-known stats fill a quiet row, and a frame's figures win", () => {
  const stats = { top10_bps: 3_100, dev: { bps: 450, sold: false }, net_usd: "1250.00", net_as_of_ms: NOW };
  const curve = coin("quiet", { venue: "blast_curve", trader_stats: stats });
  const quiet = coinStatsOf({}, { window: "24h", health: traderHealthOf(undefined, "24h", NOW, false, curve) });
  assert.deepEqual(shown(quiet), { net: "+$1.3K", top10: "31%", dev: "4.5%" }, "no frame yet: the read's figures");
  assert.equal(traderHealthOf(undefined, "1h", NOW, false, curve).netUsd, null, "the read's net is for its own window only");

  const frame = laneStat(homeLaneStatSchema.parse({
    k: 7, t: NOW, l: "live", m: "20000", c: 120, h: 40, p: 5_000, w: {}, dw: [0, true], t10: 2_200, fl: { "24h": [3, 1, "-20.00"] }, flt: NOW,
  }));
  assert.ok(frame);
  const changed = { ...frame, holdersAtMs: NOW, dev: { bps: null, sold: null } };
  assert.equal(traderHealthOf(changed, "24h", NOW, false, { ...curve, traderStatsAsOfMs: NOW - 1 }).devBps, 450, "a frame without a Dev keeps the read's on screen");
  const moved = traderHealthOf({ ...changed, dev: { bps: 460, sold: null } }, "24h", NOW, false, curve);
  assert.deepEqual([moved.devBps, moved.devSold], [460, false], "a moved fee cap's frame has the share, the read has the sale");
  const live = coinStatsOf({}, { window: "24h", health: traderHealthOf(frame, "24h", NOW, false, curve) });
  assert.deepEqual(shown(live), { net: "−$20", top10: "22%", dev: "Dev sold" }, "on its curve, the frame wins every figure");

  // The frame's net is the tape's over every pool, so it wins past the curve too; once its window lapses, the read's stands.
  const dex = coin("dexy", { venue: "cetus", trader_stats: stats });
  assert.equal(traderHealthOf(frame, "24h", NOW, false, dex).netUsd, -20);
  assert.equal(traderHealthOf(frame, "24h", NOW + 2 * 86_400_000, false, dex).netUsd, 1250, "a lapsed window does not hide the read's net");
});

test("trader stats: held read stats lapse as the board's clock passes the hold, with no refresh; frame figures stay", () => {
  const stats = { top10_bps: 3_100, dev: { bps: 450, sold: false }, net_usd: "1250.00", net_as_of_ms: NOW };
  const held = { ...coin("held", { venue: "cetus", trader_stats: stats }), traderStatsAsOfMs: NOW };
  assert.deepEqual(shown(coinStatsOf({}, { window: "24h", health: traderHealthOf(undefined, "24h", NOW + TRADER_STATS_HOLD_MS, false, held) })),
    { net: "+$1.3K", top10: "31%", dev: "4.5%" }, "inside the hold: the held figures");
  const lapsedAt = NOW + TRADER_STATS_HOLD_MS + 1;
  assert.deepEqual(traderHealthOf(undefined, "24h", lapsedAt, false, held), {}, "past it, with no refresh: nothing from the read");
  const frame = laneStat(homeLaneStatSchema.parse({ k: 7, t: lapsedAt, l: "live", m: "1", c: 0, h: 1, p: 1, w: {}, t10: 2_200, fl: { "24h": [3, 1, "-20.00"] }, flt: lapsedAt }));
  assert.ok(frame);
  const live = traderHealthOf(frame, "24h", lapsedAt, false, held);
  assert.equal(live.top10Bps, 2_200, "a frame's figures stand");
  assert.equal(live.netUsd, -20);
  assert.equal(live.devBps, undefined, "the lapsed read's dev is gone");
  // A row that carries its own stats is as fresh as its page: never lapsed by the hold.
  assert.equal(traderHealthOf(undefined, "24h", lapsedAt, false, coin("own", { venue: "cetus", trader_stats: stats })).top10Bps, 3_100);
});

test("trader stats: a stat that can never have a figure stays empty with its reason, and sorts as none", () => {
  const ecosystem = coin("external", { venue: "cetus", launch_id: null, trader_stats: { top10_bps: null, dev: null, net_usd: "0.00", net_as_of_ms: NOW } });
  const stats = coinStatsOf({}, { window: "24h", trades: { total: 0 }, health: traderHealthOf(undefined, "24h", NOW, false, ecosystem) });
  assert.deepEqual(shown(stats), {}, "nothing drawn, no dash");
  assert.equal(stats.dev?.say, "No known Dev wallet");
  assert.equal(stats.top10?.say, "No Top 10 share for this coin yet");
  assert.equal(stats.top10?.none, true);
  // A Blast curve coin, a sale's coin or a Blast V1 coin (pool only, no curve row) with no share yet keeps "yet": its share is coming.
  const unread = { top10_bps: null, dev: { bps: 100, sold: false }, net_usd: null, net_as_of_ms: null };
  const v1 = coin("v1", { venue: "bluefin", launch_id: null, presale_id: null, coin_type: listedType("OLDIE"), trader_stats: unread });
  for (const blast of [coin("curve", { venue: "cetus", launch_id: `0x${"a".repeat(64)}`, trader_stats: unread }), coin("sold", { venue: "cetus", launch_id: null, presale_id: `0x${"b".repeat(64)}`, trader_stats: unread }), v1]) {
    assert.equal(coinStatsOf({}, { window: "24h", health: traderHealthOf(undefined, "24h", NOW, false, blast) }).top10?.say, "No Top 10 share for this coin yet");
  }
  assert.equal(stats.net?.say, "No trades in the last 24 hours");
  const even = coinStatsOf({}, { window: "24h", trades: { total: 4 }, health: { netUsd: 0, devBps: 0 } });
  assert.equal(even.net?.say, "Buys and sells even over the last 24 hours");
  assert.equal(even.dev?.text, "0%", "a dev holding nothing is a reading, so Dev shows it");
  assert.equal(even.dev?.none, undefined, "it fills the cell instead of leaving it empty");
  assert.equal(even.dev?.say, "The dev holds less than 0.01%");
  // No buy or sell side on the window's swaps: Net stays empty with its reason, like Top 10 and Dev.
  const unsided = coin("unsided", { venue: "cetus", trader_stats: { top10_bps: 2_000, dev: null, net_usd: null, net_as_of_ms: null } });
  const blank = coinStatsOf({}, { window: "24h", trades: { total: 9 }, health: traderHealthOf(undefined, "24h", NOW, false, unsided) });
  assert.equal(blank.net?.none, true);
  assert.equal(blank.net?.say, "Net flow for this coin is on its way");
  assert.equal(coinStatsOf({}, { window: "1h", health: traderHealthOf(undefined, "1h", NOW, false, unsided) }).net, undefined, "another window's read says nothing about this one");
  // A frame with a 5m flow, six minutes old: the window went quiet, its trades are tracked, so no reason is given.
  const quietFive = coin("quiet5", { venue: "cetus", activity: { ...coin("x").activity, window: "5m", from_ms: NOW - 300_000 }, trader_stats: { top10_bps: 2_000, dev: null, net_usd: null, net_as_of_ms: null } });
  const lapsed = laneStat(homeLaneStatSchema.parse({ k: 9, t: NOW, l: "live", m: "1", c: 0, h: 1, p: 1, w: {}, fl: { "5m": [2, 1, "40.00"] }, flt: NOW - 360_000 }));
  assert.ok(lapsed);
  const lapsedHealth = traderHealthOf(lapsed, "5m", NOW, false, quietFive);
  assert.equal(lapsedHealth.netUntracked, undefined);
  assert.equal(coinStatsOf({}, { window: "5m", health: lapsedHealth }).net, undefined, "a lapsed frame's quiet window says nothing");
  // A frame with no flow for the window at all: the read's missing net keeps its reason.
  const flowless = laneStat(homeLaneStatSchema.parse({ k: 9, t: NOW, l: "live", m: "1", c: 0, h: 1, p: 1, w: {} }));
  assert.ok(flowless);
  assert.equal(coinStatsOf({}, { window: "5m", health: traderHealthOf(flowless, "5m", NOW, false, quietFive) }).net?.say, "Net flow for this coin is on its way");

  const figures = liveFigures(ecosystem, { window: "24h", nowMs: NOW });
  assert.equal(rankFigure(ecosystem, figures, "dev", "24h", NOW), null);
  const rows = ["A", "B"];
  assert.equal(shownTrendingSort(rows, "net", () => null), "trending", "a header sort over an empty column falls back to Trending");
  assert.equal(shownTrendingSort(rows, "net", (row) => row === "B" ? 5 : null), "net");
  assert.equal(shownTrendingSort([], "net", () => null), "net", "no rows yet: the choice holds");
});

test("Top 10 explains explicit holder coverage while preserving any measured share", () => {
  const withMissingShare = { top10_bps: null, dev: null, net_usd: null };
  const frame = laneStat(homeLaneStatSchema.parse({ k: 7, t: NOW, l: "live", m: "1", c: 0, h: 1, p: 1, w: {}, t10: 2_500 }));
  assert.ok(frame);
  const top10Of = (row: AppHomeCoin, live?: typeof frame) =>
    coinStatsOf({}, { window: "24h", health: traderHealthOf(live, "24h", NOW, false, row) }).top10;
  for (const symbol of ["BROOK", "MEOW", "vaultBTC"]) {
    const coinType = listedType(symbol);
    const row = coin("outside", { coin_type: coinType, venue: "cetus", launch_id: null });
    assert.equal(top10Of(row)?.say, "Top 10 shows for coins launched on Blast", symbol);
    assert.equal(top10Of({ ...row, trader_stats: withMissingShare })?.say, "Top 10 shows for coins launched on Blast", symbol);
    const measured = { ...row, trader_stats: { ...withMissingShare, top10_bps: 1_000 } };
    assert.equal(top10Of(measured)?.text, "10%", symbol);
    assert.equal(top10Of(measured, frame)?.text, "25%", symbol);
  }

  const community = coin("community", { coin_type: listedType("SOLO"), venue: "cetus", launch_id: null, trader_stats: withMissingShare });
  assert.equal(top10Of(community)?.say, "No Top 10 share for this coin yet");
  assert.equal(top10Of({ ...community, trader_stats: { ...withMissingShare, top10_bps: 3_000 } })?.text, "30%");
});

test("trader stats: a row the read sent without trader_stats leaves Top 10, Dev and Net plain empty, with no reason", () => {
  // The Discover read drops the field when its holder health read misses its budget: that says nothing about the coin.
  const absent = coin("cold", { venue: "cetus" });
  const flowless = laneStat(homeLaneStatSchema.parse({ k: 9, t: NOW, l: "live", m: "1", c: 0, h: 1, p: 1, w: {} }));
  assert.ok(flowless);
  const lapsedHold = { ...coin("lapsed", { venue: "cetus", trader_stats: { top10_bps: null, dev: null, net_usd: null, net_as_of_ms: null } }), traderStatsAsOfMs: NOW - TRADER_STATS_HOLD_MS - 1 };
  for (const [label, health] of [
    ["no frame", traderHealthOf(undefined, "24h", NOW, false, absent)],
    ["a frame without holder figures", traderHealthOf(flowless, "24h", NOW, false, absent)],
    ["the board's model", liveFigures(absent, { window: "24h", nowMs: NOW }).health],
    ["a held read past its hold", traderHealthOf(undefined, "24h", NOW, false, lapsedHold)],
  ] as const) {
    const stats = coinStatsOf({}, { window: "24h", trades: { total: 3 }, health });
    assert.deepEqual([stats.top10, stats.dev, stats.net], [undefined, undefined, undefined], `${label}: no cell, so no title and nothing spoken`);
  }
  // The reason shows only when the read carries the field and it says the value is missing.
  const missing = coin("missing", { venue: "cetus", trader_stats: { top10_bps: null, dev: null, net_usd: "0.00", net_as_of_ms: NOW } });
  const said = coinStatsOf({}, { window: "24h", trades: { total: 3 }, health: traderHealthOf(undefined, "24h", NOW, false, missing) });
  assert.equal(said.top10?.say, "No Top 10 share for this coin yet");
  assert.equal(said.dev?.say, "No known Dev wallet");
});

test("trader stats: a newer read beats an older frame's net, a lapsed frame gives way to it, and read figures are never old", () => {
  const toMs = coin("clock").activity.to_ms;
  const stats = { top10_bps: 3_100, dev: { bps: 450, sold: false }, net_usd: "100.00", net_as_of_ms: toMs };
  const curve = coin("fresh", { venue: "blast_curve", trader_stats: stats });
  const frameAt = (flt: number) => laneStat(homeLaneStatSchema.parse({ k: 7, t: flt, l: "live", m: "20000", c: 120, h: 40, p: 5_000, w: {}, fl: { "24h": [3, 1, "500.00"] }, flt }));
  const older = frameAt(toMs - 20 * 3_600_000);
  const newer = frameAt(toMs + 1_000);
  assert.ok(older && newer);
  assert.equal(traderHealthOf(older, "24h", toMs, false, curve).netUsd, 100, "the read counted after the frame: its net stands");
  assert.equal(traderHealthOf(newer, "24h", toMs, false, curve).netUsd, 500, "a frame newer than the read wins");
  assert.equal(traderHealthOf(older, "24h", toMs + 5 * 3_600_000, false, curve).netUsd, 100, "a lapsed frame gives way to the read, not to nothing");
  const oldServer = coin("fresh", { venue: "blast_curve", trader_stats: { top10_bps: stats.top10_bps, dev: stats.dev, net_usd: stats.net_usd } });
  assert.equal(traderHealthOf(older, "24h", toMs, false, oldServer).netUsd, 100, "an undated read is dated by its activity window's end");

  // The feed is down and its frame carries no holder figures: the read's Top 10 and Dev are not "old".
  const held = coinStatsOf({}, { window: "24h", health: traderHealthOf(older, "24h", toMs, true, curve) });
  assert.equal(held.top10?.old, undefined);
  assert.equal(held.dev?.old, undefined);
  assert.equal(held.net?.old, undefined);

  const sale = coin("sale", { venue: "blast_curve", lifecycle: "live", sale: { start_ms: 0, end_ms: NOW + 1, raise_target: "1", raised: "0", participants: 0 } });
  const inSale = coinStatsOf({}, { window: "24h", health: traderHealthOf(undefined, "24h", NOW, false, sale) });
  assert.deepEqual(shown(inSale), {}, "a sale shows no trades, holders or dev");
  assert.equal(inSale.net?.say, "Trading opens after the sale");
  assert.equal(inSale.dev?.say, "Trading opens after the sale");
  const ended = coinStatsOf({}, { window: "24h", health: traderHealthOf(undefined, "24h", NOW + 2, false, sale) });
  assert.equal(ended.net?.say, "Not trading yet", "an ended sale never promises trading");
  assert.equal(coinStatsOf({}, { window: "24h", health: traderHealthOf(undefined, "24h", undefined, false, sale) }).net?.say, "Not trading yet", "no clock: no promise");

  // A newer read with no net of its own (unknown, or another window) never blanks the frame's.
  const unknown = coin("unknown", { venue: "cetus", trader_stats: { ...stats, net_usd: null } });
  assert.equal(traderHealthOf(older, "24h", toMs, false, unknown).netUsd, 500);
  assert.equal(traderHealthOf(older, "1h", toMs, false, curve).netUsd, null, "the frame has no 1h flow and the read is the day's");

  const nobody = coinStatsOf({}, { window: "24h", health: traderHealthOf(undefined, "24h", NOW, false, coin("nobody", { trader_stats: { ...stats, top10_bps: 0 } })) });
  assert.equal(nobody.top10?.text, "0%", "a floored zero is a reading, so Top 10 shows it");
  assert.equal(nobody.top10?.none, undefined, "it fills the cell instead of leaving it empty");
  assert.equal(nobody.top10?.say, "Top 10 holders own less than 0.01%");
});

test("trader stats: a 1m net is unknown once a slice it counted leaves, until a count made after", () => {
  // At NOW the frame's 1m net is +$80: a $100 buy leaving at NOW + 10 s and a $20 sell leaving at NOW + 59 s.
  const stat = { ...laneStat(homeLaneStatSchema.parse({ k: 5, t: NOW, l: "live", m: "1000", c: 0, h: 20, p: 100, w: {}, dw: [0, true], fl: { "1m": [1, 1, "80.00"] }, flt: NOW }))!,
    windows: { "1m": { volumeUsd: "120.00", changeBps: null, buckets: [[NOW + 10_000, "100.00"], [NOW + 59_000, "20.00"]] as const } } };
  assert.equal(traderHealthOf(stat, "1m", NOW + 5_000).netUsd, 80);
  assert.equal(traderHealthOf(stat, "1m", NOW + 11_000).netUsd ?? null, null, "the buy left: +$80 would be the wrong sign");
  const rolled = coinStatsOf({}, { window: "1m", health: traderHealthOf(stat, "1m", NOW + 11_000) });
  assert.deepEqual([rolled.net?.none, rolled.net?.say], [true, "Net flow for the last 1 minute updates with the next trade"], "the empty cell says why");
  const read = (asOf: number) => ({ trader_stats: { top10_bps: null, dev: null, net_usd: "-20.00", net_as_of_ms: asOf }, sale: null, lifecycle: "bonding", activity: { window: "1m", to_ms: asOf } }) as const;
  assert.equal(traderHealthOf(stat, "1m", NOW + 13_000, false, read(NOW + 12_000) as never).netUsd, -20, "a count made after it left");
  assert.equal(traderHealthOf(stat, "1m", NOW + 13_000, false, read(NOW + 9_000) as never).netUsd ?? null, null, "a count from before it left still holds it");
});

/** What a minute's cells show of a coin's own frame: its dollars, its count and its net. */
function minuteOf(minute: object, nowMs: number, over: Partial<Record<keyof AppHomeCoin, unknown>> = {}, feedLive = true) {
  const frame = { type: "coin_stats", pool_key: "blast_curve:0x1", checkpoint: 9, timestamp_ms: NOW + 1_000, lifecycle: "live", windows: { "1m": minute } } as unknown as CoinStatsFrame;
  const read = { trader_stats: { top10_bps: null, dev: null, net_usd: "99.00", net_as_of_ms: NOW }, activity: { window: "1m", scope: "pool", bought: [], sold: [], committed: [], events: 7, to_ms: NOW }, last_trade_ms: NOW };
  const row = coin("roll", { ...read, ...over });
  const figures = liveFigures(row, { stat: mergeStat(undefined, frame), window: "1m", nowMs, feedLive });
  const trades = windowTrades(row, figures, "1m");
  return { usd: figures.volume.text, trades: trades && [trades.buys, trades.sells], net: figures.health?.netUsd ?? null };
}

test("a minute's dollars, count and net are of the same trades, or there is no net", () => {
  const slice = (ago: number, buys: number, sells: number, usd: string | null) => ({ slice_ms: NOW + 1_000 - ago, buys, sells, trades: buys + sells, volume_usd: usd, unpriced: usd === null ? 1 : 0 });
  // The calendar minute holds one sell; the 60 seconds hold the buy before it too.
  const across = { buys: 0, sells: 1, trades: 1, volume_usd: "7", buy_usd: "0", sell_usd: "7", unpriced: 0, change_bps: null, slices: [slice(50_000, 1, 0, "10"), slice(1_000, 0, 1, "7")] };
  assert.deepEqual(minuteOf(across, NOW + 2_000), { usd: "$17", trades: [1, 1], net: null }, "the frame's own net is of one trade, and the page adds none up");
  assert.deepEqual(minuteOf(across, NOW + 12_000), { usd: "$7", trades: [0, 1], net: null }, "the buy left both");
  assert.deepEqual(minuteOf(across, NOW + 61_000), { usd: null, trades: [0, 0], net: null }, "nothing left: no trades, not the read's seven, nor its net of them");
  const swaps = { dex_swaps: { count: 7, to_ms: NOW, market_checkpoint: 1, sides: { buys: 4, sells: 3 } }, dex_volume: { usd: "50.00", usd_complete: true } };
  assert.deepEqual(minuteOf(across, NOW + 2_000, swaps).trades, [1, 1], "the read's count goes with the read's dollars");
  assert.deepEqual([minuteOf(across, NOW + 2_000, swaps, false).usd, minuteOf(across, NOW + 2_000, swaps, false).trades], ["$50", [4, 3]], "a feed that is down: both are the read's");

  const within = { ...across, buys: 1, trades: 2, volume_usd: "17", buy_usd: "10", slices: [slice(20_000, 1, 0, "10"), slice(1_000, 0, 1, "7")] };
  assert.deepEqual(minuteOf(within, NOW + 2_000), { usd: "$17", trades: [1, 1], net: 3 }, "all in one minute: the net is of the same two");
  const unpriced = { ...within, volume_usd: null, buy_usd: null, unpriced: 1, slices: [slice(20_000, 1, 0, null), slice(1_000, 0, 1, "7")] };
  assert.deepEqual(minuteOf(unpriced, NOW + 2_000), { usd: null, trades: [1, 1], net: null }, "a trade without a price: counted, no dollars, and never the read's older net");
  assert.deepEqual(minuteOf(unpriced, NOW + 42_000), { usd: "$7", trades: [0, 1], net: null }, "its slice left: dollars again");
});

test("a minute's net stays while the seconds pass, until a slice leaves", () => {
  const slice = (ago: number, buys: number, sells: number, usd: string) => ({ slice_ms: NOW + 1_000 - ago, buys, sells, trades: buys + sells, volume_usd: usd, unpriced: 0 });
  const frame = (slices: readonly object[]) => ({ buys: 1, sells: 1, trades: 2, volume_usd: "17", buy_usd: "10", sell_usd: "7", unpriced: 0, change_bps: null, slices });
  const steady = frame([slice(40_000, 1, 0, "10"), slice(20_000, 0, 1, "7")]);
  assert.deepEqual([2, 10, 19].map((after) => minuteOf(steady, NOW + after * 1_000).net), [3, 3, 3]);
  assert.equal(minuteOf(steady, NOW + 30_000).net, null, "the buy left");
});

test("a net the read counted is not the minute's once the stream counted later", () => {
  const slice = (at: number, over: object) => ({ slice_ms: NOW + at, buys: 1, sells: 0, trades: 1, volume_usd: "10", unpriced: 0, ...over });
  // A $10 buy, then a $7 sell just before the read's count of +$3. A $1 buy joins the sell's slice just after it.
  const mixed = slice(-4_000, { sells: 1, trades: 2, volume_usd: "8" });
  const minute = { buys: 2, sells: 1, trades: 3, volume_usd: "18", unpriced: 0, change_bps: null, slices: [slice(-30_000, {}), mixed] };
  const read = { trader_stats: { top10_bps: null, dev: null, net_usd: "3.00", net_as_of_ms: NOW } };
  assert.equal(minuteOf(minute, NOW + 1_000, read).net, null, "+$3 was before the last buy");
  assert.equal(minuteOf({ ...minute, buy_usd: "11", sell_usd: "7" }, NOW + 1_000, read).net, 4, "with each side in dollars the stream says it");
  // A $10 buy leaves before the frame, which lists only what is still in the minute: +$4 held it.
  const later = { buys: 1, sells: 1, trades: 2, volume_usd: "8", unpriced: 0, change_bps: null, slices: [slice(-24_000, { sells: 1, trades: 2, volume_usd: "8" })] };
  assert.equal(minuteOf(later, NOW + 2_000, { trader_stats: { ...read.trader_stats, net_usd: "4.00", net_as_of_ms: NOW - 5_000 } }).net, null);
});

test("a minute whose every trade has a price is its whole sum, however small", () => {
  const slice = (ago: number, usd: string) => ({ slice_ms: NOW + 1_000 - ago, buys: 1, sells: 0, trades: 1, volume_usd: usd, unpriced: 0 });
  const small = { buys: 2, sells: 0, trades: 2, volume_usd: "0.25", buy_usd: "0.25", sell_usd: "0", unpriced: 0, change_bps: null, slices: [slice(20_000, "0.1"), slice(10_000, "0.15")] };
  assert.equal(minuteOf(small, NOW + 2_000).usd, "<$1", "not \"being priced\"");
  const unsaid = { ...small, slices: small.slices.map((each) => ({ ...each, unpriced: undefined })) };
  assert.equal(minuteOf(unsaid, NOW + 2_000).usd, null, "an older server doesn't say whether one had none");
});

test("trader stats: Top 10 states it leaves out service wallets only when the read says so, and a frame's figure keeps the rule", () => {
  const stats = { top10_bps: 3_100, dev: { bps: 450, sold: false }, net_usd: "1250.00", net_as_of_ms: NOW };
  const plain = coinStatsOf({}, { window: "24h", health: traderHealthOf(undefined, "24h", NOW, false, coin("plain", { venue: "cetus", trader_stats: stats })) }).top10;
  assert.equal(plain?.excludesServices, undefined);
  assert.equal(plain?.say, "Top 10 holders own 31%");
  assert.equal(statLabel("top10", plain), "Top 10", "without the flag the label is today's");

  const ruled = coin("ruled", { venue: "cetus", trader_stats: { ...stats, top10_excludes_services: true } });
  const read = coinStatsOf({}, { window: "24h", health: traderHealthOf(undefined, "24h", NOW, false, ruled) }).top10;
  assert.equal(read?.text, "31%");
  assert.equal(read?.excludesServices, true);
  assert.equal(read?.say, "Top 10 holders own 31%, service wallets left out");
  assert.equal(statLabel("top10", read), TOP10_SERVICES_WORD);
  assert.equal(statLabel("dev", read), "Dev", "only Top 10 carries the rule");

  const frame = laneStat(homeLaneStatSchema.parse({ k: 7, t: NOW, l: "live", m: "1", c: 0, h: 1, p: 1, w: {}, t10: 2_200 }));
  assert.ok(frame);
  const live = coinStatsOf({}, { window: "24h", health: traderHealthOf(frame, "24h", NOW, false, ruled) }).top10;
  assert.equal(live?.text, "22%", "the frame's figure wins");
  assert.equal(live?.excludesServices, true, "the server's rule stays with it");

  const missing = coinStatsOf({}, { window: "24h", health: traderHealthOf(undefined, "24h", NOW, false, coin("none", { venue: "cetus", trader_stats: { ...stats, top10_bps: null, top10_excludes_services: true } })) }).top10;
  assert.equal(missing?.none, true);
  assert.equal(missing?.excludesServices, undefined, "no figure, no rule to state");
});
