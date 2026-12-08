import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { CARD_STAT_KEYS, phoneStatLines, shareText, shownStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { fittingExtras } from "#web/components/blast-ui/blocks/home/desktop/DesktopTrending.tsx";

import { homeWindowChoices, liveFigures, type LiveFigures } from "./app-home-model.ts";
import { sortByFigure } from "./desktop/desktop-home-model.ts";
import { trendingFigure } from "./desktop/trending-rows.ts";
import { homeCoinView } from "./home-coin-view.ts";
import { traderHealthOf, type TraderHealth } from "./trader-stats.ts";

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

test("trader stats: the eight fixture cases show what they have and nothing else", () => {
  const fresh = view({ row: coin("frog", { creator: creator({ x_handle: "frogdad", x_followers: 312 }) }) });
  assert.deepEqual(shown(fresh.view.stats), {}, "new coin: no trades, no shares, no zeros");
  assert.deepEqual(fresh.view.creator && { name: fresh.view.creator.name, followers: fresh.view.creator.followers, launches: fresh.view.creator.launches },
    { name: "@frogdad", followers: "312", launches: undefined }, "no earlier launches draws no launches item");
  assert.deepEqual(phoneStatLines(fresh.view).map((line) => line.word), ["Followers"]);

  const busy = view({
    row: coin("shibs", { pro_traders: 7, creator: creator({ x_handle: "shibmaxi", x_followers: 48_000, launches: 4, graduated: 1 }) }),
    tape: { buys: 3_000, sells: 1_100 },
    health: { top10Bps: 2_200, devBps: 300, netUsd: 18_000, sniperBps: 400, insiderBps: 100, bundledBps: 200, feesUsd: 1_800 },
  });
  assert.deepEqual(shown(busy.view.stats), {
    tx: "4.1K", net: "+$18K", top10: "22%", dev: "3%", snipers: "4%", insiders: "1%", bundled: "2%", fees: "$1.8K", pros: "7",
  });
  assert.equal(busy.view.stats.net?.tone, "up");
  assert.match(busy.view.stats.tx?.say ?? "", /4,100 trades in the last 24 hours: 3,000 buys, 1,100 sells/);
  assert.equal(busy.view.creator?.launches, "4 · 1 grad");
  assert.deepEqual(shownStats(busy.view.stats, CARD_STAT_KEYS).map(([key]) => key), ["tx", "top10", "dev", "net"], "the card's four, in order");
  assert.deepEqual(phoneStatLines(busy.view).map((line) => line.word),
    ["TX", "Net", "Top 10", "Dev", "Snipers", "Insiders", "Bundled", "Fees", "Pros", "Followers", "Launches"]);

  const quiet = view({ row: coin("ottr"), tape: { buys: 2, sells: 1 }, health: { netUsd: -120, top10Bps: 4_100, devBps: 900 } });
  assert.deepEqual(shown(quiet.view.stats), { tx: "3", net: "−$120", top10: "41%", dev: "9%" });
  assert.equal(quiet.view.stats.net?.tone, "down");

  const graduated = view({
    row: coin("bcat", { pool_key: "cetus:0xpool", pool_liquidity: { pool_key: "cetus:0xpool", usd: "310000" }, pro_traders: 23 }),
    dex: { count: 2_200, buys: 1_400, sells: 800 }, health: { top10Bps: 1_500, devBps: null, netUsd: 41_000 },
  }, "graduated");
  assert.deepEqual(shown(graduated.view.stats), { tx: "2.2K", net: "+$41K", top10: "15%", liq: "$310K", pros: "23" }, "no dev figure, no dev item");

  const plain = view({ row: coin("plain", { creator: creator() }), tape: { buys: 200, sells: 12 }, health: { devBps: 500 } });
  assert.deepEqual(plain.view.creator && { name: plain.view.creator.name, named: plain.view.creator.named, address: plain.view.creator.address },
    { name: "0x3f2a…9c1d", named: false, address: WALLET }, "no X and no callsign: the short wallet, copied whole");
  assert.equal(view({ row: coin("call", { creator: creator({ callsign: "rocketman" }) }) }).view.creator?.name, "rocketman");
  assert.equal(view({ row: coin("anon", { creator: null }) }).view.creator, undefined, "unknown creator: no line");

  const sold = view({ row: coin("radar"), tape: { buys: 300, sells: 340 }, health: { devSold: true, devBps: 0, sniperBps: 600 } });
  assert.equal(sold.view.stats.dev?.text, "Dev sold");
  assert.equal(sold.view.stats.dev?.sold, true);
  assert.equal(phoneStatLines(sold.view).find((line) => line.key === "dev")?.sold, true);

  const snipers = view({ row: coin("fast"), tape: { buys: 600, sells: 303 }, health: { sniperBps: 3_800, bundledBps: 1_100, insiderBps: 700 } });
  assert.deepEqual(shown(snipers.view.stats), { tx: "903", snipers: "38%", insiders: "7%", bundled: "11%" }, "risk shares in plain numbers");
  assert.equal(snipers.view.stats.snipers?.tone, undefined, "risk shares stay neutral");

  const long = view({
    row: coin("superlongtickerx", { name: "Extraordinarily Long Coin Name Of The Century", creator: creator({ x_handle: "averylonghandle", x_followers: 1_240_000, launches: 28, graduated: 11 }) }),
    tape: { buys: 9_000, sells: 3_000 }, health: { devBps: 5, netUsd: 412_000 },
  });
  assert.deepEqual(shown(long.view.stats), { tx: "12K", net: "+$412K", dev: "<0.1%" }, "a tiny share is <0.1%, never 0%");
  assert.equal(long.view.creator?.followers, "1.2M");
});

test("trader stats: shares never read as zero or round up to a milestone", () => {
  assert.equal(shareText(null), null);
  assert.equal(shareText(0), null);
  assert.equal(shareText(-4), null);
  assert.equal(shareText(9), "<0.1%");
  assert.equal(shareText(10), "0.1%");
  assert.equal(shareText(450), "4.5%");
  assert.equal(shareText(400), "4%");
  assert.equal(shareText(9_996), "99%");
});

test("trader stats: the feed adapter gives nothing today, so every health stat hides", () => {
  assert.deepEqual(traderHealthOf(undefined, "1h"), {});
  const row = coin("a");
  assert.deepEqual(liveFigures(row).health, {});
  assert.deepEqual(shown(homeCoinView(row, liveFigures(row), { column: "new", hot: false, nowMs: NOW }).stats), {});
});

test("trader stats: List sort puts rows with no value last in both directions", () => {
  const rows = [
    view({ row: coin("a"), health: { sniperBps: 200 } }),
    view({ row: coin("b") }),
    view({ row: coin("c"), health: { sniperBps: 3_800 } }),
    view({ row: coin("d"), health: { netUsd: -50 } }),
  ];
  const byKey = new Map(rows.map((entry) => [entry.view.symbol, entry]));
  const figure = (symbol: string, key: string) => {
    const entry = byKey.get(symbol)!;
    return trendingFigure(coin(symbol.toLowerCase()), "24h", entry.figures, entry.figures, key);
  };
  const order = (key: string, asc: boolean) => sortByFigure(["A", "B", "C", "D"], { key, asc }, figure).join("");
  assert.equal(order("snipers", false), "CABD");
  assert.equal(order("snipers", true), "ACBD");
  assert.equal(order("net", false), "DABC");
  assert.equal(order("net", true), "DABC");
});

test("trader stats: extra List columns drop from the end when the coin column would get too narrow", () => {
  const all = ["net", "top10", "dev", "snipers"] as const;
  assert.deepEqual(fittingExtras(all, true, null), { stats: all, creator: true }, "before measuring, all");
  assert.deepEqual(fittingExtras(all, true, 2_000), { stats: all, creator: true });
  assert.deepEqual(fittingExtras(all, true, 220 + 78 * 4), { stats: all, creator: false }, "Creator goes first");
  assert.deepEqual(fittingExtras(all, true, 220 + 78 * 2), { stats: ["net", "top10"], creator: false });
  assert.deepEqual(fittingExtras(all, false, 200), { stats: [], creator: false });
});

test("window chooser: 1m hides until the feed reports it, then leads the five", () => {
  assert.deepEqual(homeWindowChoices(), ["1h", "24h"]);
  assert.deepEqual(homeWindowChoices(["5m", "1h", "6h", "24h"], true), ["1m", "5m", "1h", "6h", "24h"]);
});

test("trader stats: the adapter reads the feed's final names, and quote amounts need a dollar rate", () => {
  const stat = {
    dev: { bps: 300, sold: false }, top10Bps: 2_200, sniperBps: 400, insiderBps: 100, bundledBps: 200,
    feesQuote: "2000000000", netQuote: { "1h": "-5000000000" },
  } as unknown as Parameters<typeof traderHealthOf>[0];
  assert.deepEqual(traderHealthOf(stat, "1h", { decimals: 9, usd: 4 }), {
    devBps: 300, devSold: false, top10Bps: 2_200, sniperBps: 400, insiderBps: 100, bundledBps: 200, netUsd: -20, feesUsd: 8,
  });
  const noRate = traderHealthOf(stat, "1h");
  assert.equal(noRate.netUsd, null, "no dollar rate: net stays hidden, never a guess");
  assert.equal(noRate.feesUsd, null);
  assert.equal(traderHealthOf(stat, "24h", { decimals: 9, usd: 4 }).netUsd, null, "net is per window");
  const sparse = traderHealthOf({ dev: { bps: null, sold: true } } as unknown as Parameters<typeof traderHealthOf>[0], "1h");
  assert.equal(sparse.devSold, true);
  assert.equal(sparse.top10Bps, undefined, "a field the feed has not sent stays absent");
});
