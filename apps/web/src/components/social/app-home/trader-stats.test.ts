import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import { CARD_STAT_KEYS, phoneStatLines, shareText, shownStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";

import { homeQuoteUsd, liveFigures, type LiveFigures } from "./app-home-model.ts";
import { sortByFigure } from "./desktop/desktop-home-model.ts";
import { trendingFigure } from "./desktop/trending-rows.ts";
import { homeCoinView, neverTraded, windowTrades } from "./home-coin-view.ts";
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
const statsOf = (entry: ReturnType<typeof view>) => entry.view.stats ?? {};

test("trader stats: the eight fixture cases show what they have and nothing else", () => {
  const fresh = view({ row: coin("frog", { creator: creator({ x_handle: "frogdad", x_followers: 312 }) }) });
  assert.deepEqual(shown(fresh.view.stats), {}, "new coin: no trades, no shares, no zeros");
  assert.deepEqual(fresh.view.creator && { name: fresh.view.creator.name, followers: fresh.view.creator.followers, launches: fresh.view.creator.launches },
    { name: "@frogdad", followers: "312 followers", launches: undefined }, "no earlier launches draws no launches item");
  assert.deepEqual(phoneStatLines(fresh.view).map((line) => line.text), ["312 followers"]);

  const busy = view({
    row: coin("shibs", { pro_traders: 7, creator: creator({ x_handle: "shibmaxi", x_followers: 48_000, launches: 4, graduated: 1 }) }),
    tape: { buys: 3_000, sells: 1_100 },
    health: { top10Bps: 2_200, devBps: 300, netUsd: 18_000, sniperBps: 400, insiderBps: 100, bundledBps: 200, feesUsd: 1_800 },
  });
  assert.deepEqual(shown(statsOf(busy)), {
    tx: "4.1K", net: "+$18K", top10: "22%", dev: "3%", snipers: "4%", insiders: "1%", bundled: "2%", fees: "$1.8K", pros: "7",
  });
  assert.equal(statsOf(busy).net?.tone, "up");
  assert.match(statsOf(busy).tx?.say ?? "", /4,100 trades in the last 24 hours: 3,000 buys, 1,100 sells/);
  assert.equal(busy.view.creator?.followers, "48K followers");
  assert.equal(busy.view.creator?.launches, "4 launches · 1 graduated");
  assert.deepEqual(shownStats(busy.view.stats, CARD_STAT_KEYS).map(([key]) => key), ["tx", "net", "top10", "dev"], "the card's four, in order");
  assert.deepEqual(phoneStatLines(busy.view).map((line) => line.word || line.text),
    ["TX", "Net", "Top 10", "Dev", "Snipers", "Insiders", "Bundled", "Fees", "Pros", "48K followers", "4 launches · 1 graduated"]);

  const quiet = view({ row: coin("ottr"), tape: { buys: 2, sells: 1 }, health: { netUsd: -120, top10Bps: 4_100, devBps: 900 } });
  assert.deepEqual(shown(statsOf(quiet)), { tx: "3", net: "−$120", top10: "41%", dev: "9%" });
  assert.equal(statsOf(quiet).net?.tone, "down");

  const graduated = view({
    row: coin("bcat", { pool_key: "cetus:0xpool", pool_liquidity: { pool_key: "cetus:0xpool", usd: "310000" }, pro_traders: 23 }),
    dex: { count: 2_200, buys: 1_400, sells: 800 }, health: { top10Bps: 1_500, devBps: null, netUsd: 41_000 },
  }, "graduated");
  assert.deepEqual(shown(statsOf(graduated)), { tx: "2.2K", net: "+$41K", top10: "15%", liq: "$310K", pros: "23" }, "no dev figure, no dev item");
  assert.equal(phoneStatLines(graduated.view).some((line) => line.key === "liq"), false, "the phone Stats list leaves Liq to the activity line");

  const plain = view({ row: coin("plain", { creator: creator() }), tape: { buys: 200, sells: 12 }, health: { devBps: 500 } });
  assert.deepEqual(plain.view.creator && { name: plain.view.creator.name, named: plain.view.creator.named, address: plain.view.creator.address },
    { name: "0x3f2a…9c1d", named: false, address: WALLET }, "no X and no callsign: the short wallet, copied whole");
  assert.equal(view({ row: coin("call", { creator: creator({ callsign: "rocketman" }) }) }).view.creator?.name, "rocketman");
  assert.equal(view({ row: coin("anon", { creator: null }) }).view.creator, undefined, "unknown creator: no line");

  const sold = view({ row: coin("radar"), tape: { buys: 300, sells: 340 }, health: { devSold: true, devBps: 0, sniperBps: 600 } });
  assert.equal(statsOf(sold).dev?.text, "Dev sold");
  assert.equal(statsOf(sold).dev?.sold, true);
  assert.equal(phoneStatLines(sold.view).find((line) => line.key === "dev")?.sold, true);

  const snipers = view({ row: coin("fast"), tape: { buys: 600, sells: 303 }, health: { sniperBps: 3_800, bundledBps: 1_100, insiderBps: 700 } });
  assert.deepEqual(shown(statsOf(snipers)), { tx: "903", snipers: "38%", insiders: "7%", bundled: "11%" }, "risk shares in plain numbers");
  assert.equal(statsOf(snipers).snipers?.tone, undefined, "risk shares stay neutral");

  const long = view({
    row: coin("superlongtickerx", { name: "Extraordinarily Long Coin Name Of The Century", creator: creator({ x_handle: "averylonghandle", x_followers: 1_240_000, launches: 28, graduated: 11 }) }),
    tape: { buys: 9_000, sells: 3_000 }, health: { devBps: 5, netUsd: 412_000 },
  });
  assert.deepEqual(shown(statsOf(long)), { tx: "12K", net: "+$412K", dev: "<0.1%" }, "a tiny share is <0.1%, never 0%");
  assert.equal(long.view.creator?.followers, "1.2M followers");
  assert.equal(view({ row: coin("one", { creator: creator({ x_handle: "solo", x_followers: 1, launches: 1 }) }) }).view.creator?.launches, "1 launch");
  assert.equal(view({ row: coin("one", { creator: creator({ x_handle: "solo", x_followers: 1 }) }) }).view.creator?.followers, "1 follower");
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

test("trader stats: Net and Fees get their dollar rate from the coin's quote", () => {
  const quoted = (type: string) => ({ quote: { type, decimals: 9 } }) as unknown as Pick<AppHomeCoin, "quote">;
  assert.equal(homeQuoteUsd(quoted(CREATE_SUI_QUOTE_TYPE), "3.5"), 3.5);
  assert.equal(homeQuoteUsd(quoted(CREATE_SUI_QUOTE_TYPE), null), null, "no SUI rate yet: net and fees hide");
  assert.equal(homeQuoteUsd(quoted(CREATE_QUOTE_TYPE), null), 1, "USDC is at par");
  assert.equal(homeQuoteUsd({ quote: null } as never, "3.5"), null, "an unknown quote has no rate");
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

test("trader stats: with no feed health, every health stat hides", () => {
  assert.deepEqual(traderHealthOf(undefined, "1h"), {});
  const row = coin("a");
  assert.deepEqual(liveFigures(row).health, {});
  assert.deepEqual(shown(homeCoinView(row, liveFigures(row), { column: "new", hot: false, nowMs: NOW }).stats), {});
  const old = traderHealthOf({ dev: { bps: 300, sold: false }, top10Bps: 2_200 } as unknown as Parameters<typeof traderHealthOf>[0], "1h", null, true);
  assert.equal(old.old, true, "held shares while the feed is not live are marked old");
});

test("trader stats: List sort puts rows with no value last in both directions", () => {
  const rows = [
    view({ row: coin("a"), health: { top10Bps: 200 } }),
    view({ row: coin("b") }),
    view({ row: coin("c"), health: { top10Bps: 3_800 } }),
    view({ row: coin("d"), health: { netUsd: -50 } }),
  ];
  const byKey = new Map(rows.map((entry) => [entry.view.symbol, entry]));
  const figure = (symbol: string, key: string) => {
    const entry = byKey.get(symbol)!;
    return trendingFigure(coin(symbol.toLowerCase()), "24h", entry.figures, entry.figures, key);
  };
  const order = (key: string, asc: boolean) => sortByFigure(["A", "B", "C", "D"], { key, asc }, figure).join("");
  assert.equal(order("top10", false), "CABD");
  assert.equal(order("top10", true), "ACBD");
  assert.equal(order("net", false), "DABC");
  assert.equal(order("net", true), "DABC");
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
