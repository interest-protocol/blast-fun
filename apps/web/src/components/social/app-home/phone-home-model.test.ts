import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";

import { quickBuyLabel as desktopLabel, quickBuyTip } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { quickBuyLabel as phoneLabel } from "#web/components/blast-ui/blocks/home/phone/coin.ts";
import { chipSort, payAtoms, phoneWallet, positionsWorth, quickBuyEnough, quickBuySheetView, rowBuy, rowSell, tickerTrade, trendingRows, trendingSort, viewSort } from "./phone-home-model.ts";
import { opensMarket, type OpeningCoin } from "#web/components/blast-ui/opening-coin.ts";
import { DEFAULT_PERCENTS, type QuickPercents } from "#web/components/blast-ui/preset-prefs.ts";
import { desktopBuyOf } from "./desktop/desktop-home-model.ts";
import { latestHomeTickerTrade, type HomeTickerTrade } from "./use-home-board.ts";

const NOW = 1_800_000_000_000;
const QUICK = { amount: "2", pay: "sui", slippageBps: 100 } as const;

function coin(over: Partial<Record<string, unknown>> = {}): AppHomeCoin {
  return {
    presale_id: null, launch_id: "0xlaunch", coin_type: "0xa::c::C", symbol: "CAT", name: "Cat", decimals: 9, icon_url: null,
    lifecycle: "live", tradable: true, curve: { lifecycle: "live" }, sale: null,
    quote: { symbol: "SUI", type: "0x2::sui::SUI" }, price_usd: "0.00002",
    ...over,
    // The window's trade count, which decides whether a percentage means anything (`tradedIn`).
    activity: { events: 7 },
  } as unknown as AppHomeCoin;
}

test("wallet pill: the total and today's move in the board's words; hidden stays hidden; unknown stays distinct from zero", () => {
  const ready = (total: number | null, today: number | null) =>
    ({ status: "ready", summary: { total_usd: total, today: today === null ? null : { usd: today * 10, pct: today } } }) as const;
  assert.deepEqual(phoneWallet(ready(999_999.99, 12_345.67), false), { value: "$999K", today: { text: "+12K%", dir: "up" } });
  assert.equal(phoneWallet(ready(0.001, null), false).value, "<$1");
  assert.deepEqual(phoneWallet(ready(20, 1), false), { value: "$20", today: { text: "+1%", dir: "up" } });
  assert.deepEqual(phoneWallet(ready(14_251.4, 1.24), false), { value: "$14,251", today: { text: "+1%", dir: "up" } });
  assert.deepEqual(phoneWallet(ready(3.42, -1.5), false), { value: "$3", today: { text: "−1%", dir: "down" } });
  assert.deepEqual(phoneWallet(ready(50, 0.001), false).today, { text: "+<1%", dir: "up" });
  assert.deepEqual(phoneWallet(ready(50, null), false).today, null, "today shows only once known");
  assert.deepEqual(phoneWallet({ status: "loading" }, false), { value: null, today: null });
  assert.notEqual(phoneWallet(ready(14_251, 96), true).value, "$14,251", "hidden amounts stay hidden");
  assert.equal(phoneWallet(ready(14_251, 96), true).today, null);
});

test("the phone keeps the priced balance and only shows a known 24h change", () => {
  const partial = { total_usd: null, known_value_usd: 226.77, unpriced_assets: true, today: { usd: -2.29, pct: -1 } } as const;
  const ready = { status: "ready", summary: partial } as const;
  assert.deepEqual(phoneWallet(ready, false),
    { value: "$226", hasUnpricedAssets: true, today: { text: "−1%", dir: "down" } });
  assert.deepEqual(phoneWallet({ status: "ready", summary: { ...partial, today: null } }, false),
    { value: "$226", hasUnpricedAssets: true, today: null });
  assert.deepEqual(phoneWallet(ready, true), phoneWallet({ status: "loading" }, true));
  assert.deepEqual(phoneWallet({ status: "ready", summary: { total_usd: null, unpriced_assets: true, today: partial.today } }, false),
    { value: null, today: null });
  assert.deepEqual(phoneWallet({ status: "ready", summary: { total_usd: 0, today: null } }, false),
    { value: "$0", today: null });
  assert.deepEqual(phoneWallet({ status: "unavailable" }, false), { value: null, today: null });
});

test("wallet pill: a total of a million or more is written compactly, so the bell keeps its place", () => {
  // The pill sits beside the notifications bell on a 320px screen, where "$1,284,000,000.75" is
  // wider than the phone. Written compactly a real wallet never comes near that width. The board
  // writes the pill as "$14,251", so the change starts at a million and smaller totals are
  // untouched; `short` is the same helper the rest of the app compacts money with.
  const ready = (total: number) =>
    ({ status: "ready", summary: { total_usd: total, today: null } }) as const;
  assert.equal(phoneWallet(ready(999_999), false).value, "$999,999", "under a million stays exact");
  assert.equal(phoneWallet(ready(1_000_000), false).value, "$1M");
  assert.equal(phoneWallet(ready(1_200_000), false).value, "$1.2M");
  assert.equal(phoneWallet(ready(1_284_000_000.75), false).value, "$1.28B");
  assert.equal(phoneWallet(ready(-2_500_000), false).value, "−$2.5M", "a loss keeps the real minus sign");
});

test("ticker: a fill carries its side, wallet, and verified venue", () => {
  /** Nobody is known here: no fill has been read. */
  const nobody = { trades: new Map(), naming: true };
  assert.equal(tickerTrade(null, nobody), null);
  const fill = { id: "t1", expiresAt: 8_000, coin: coin(), atMs: Date.UTC(2026, 11, 7, 18), actor: "0x1234567890abcdef1234567890abcdef", amount: 12, pay: "SUI", big: false };
  const pill = tickerTrade({ ...fill, side: "buy" }, nobody);
  assert.equal(pill?.verb, "bought");
  assert.equal(pill?.coin.symbol, "CAT");
  assert.ok(pill?.who.name.startsWith("0x12") && pill.who.name.endsWith("cdef"), pill?.who.name);
  const sale = tickerTrade({ ...fill, side: "sell", venue: "cetus" }, nobody);
  assert.equal(sale?.verb, "sold");
  assert.match(sale?.details ?? "", /^Cetus · Dec 7.*18:00 UTC$/);
  assert.equal(sale?.fee, undefined, "an unknown fee leaves the line out");
  const exact = tickerTrade({ ...fill, side: "sell", fees: { quote: "1", meme: "2500000", quoteDecimals: 6, quoteSymbol: "USDC" } }, nobody);
  assert.equal(exact?.fee, "Trade fee 0.000001 USDC + 0.0025 CAT");
  const free = tickerTrade({ ...fill, side: "buy", fees: { quote: "0", meme: "0", quoteDecimals: 9, quoteSymbol: "SUI" } }, nobody);
  assert.equal(free?.fee, "Trade fee 0");
});

test("ticker: a trade on its pool opens a graduated sale's coin at once", () => {
  const fill = { id: "t1", expiresAt: 8_000, coin: coin({ presale_id: `0x${"3".repeat(64)}` }), atMs: NOW, actor: null, amount: 12, pay: "SUI", big: false, side: "buy" } as const;
  const opens = (venue?: "blast_curve" | "bluefin" | "aftermath") => {
    const pill = tickerTrade({ ...fill, venue }, { trades: new Map(), naming: true })!;
    assert.match(pill.coin.href, /^\/presale\//);
    return opensMarket(pill.coin.href, desktopBuyOf(pill)!.coin as OpeningCoin);
  };
  assert.equal(opens("bluefin"), true);
  assert.equal(opens("aftermath"), false, "a routed order does not say the sale has its pool");
  assert.equal(opens(), false);
});

test("ticker: a buy by a public Blast account carries their callsign and face", () => {
  const fill = { id: "t1", position: "150:2:3:1", expiresAt: 8_000, coin: coin(), atMs: Date.UTC(2026, 11, 7, 18), actor: "0x1234567890abcdef1234567890abcdef", amount: 12, pay: "SUI", big: false, side: "buy" } as const;
  const maya = { callsign: "maya", avatar: "https://img/maya.png", tone: "violet" } as const;
  /** What this fill's own read answered: the exact answer, for this trade at this trade's time. */
  const byTrade = { trades: new Map([[fill.position, maya]] as const), naming: true };
  assert.deepEqual(tickerTrade(fill, byTrade)?.who, { name: "maya", avatar: "https://img/maya.png", tone: "violet" }, "the pill draws her face and her callsign");
  const stranger = tickerTrade({ ...fill, position: "150:9:9:9", actor: "0xsomebody" }, byTrade)?.who;
  assert.equal(stranger?.name.startsWith("0xso"), true, "a stranger keeps the short address");
  // A ball either way: a name landing while the fill is on screen must not shove the pill wider.
  assert.ok(stranger?.tone, "and still gets a ball, tinted from their wallet");
  assert.equal(stranger?.avatar, null);
  assert.ok(tickerTrade({ ...fill, position: "150:9:9:9" }, byTrade)?.who.name.startsWith("0x12"), "another trade of her wallet waits for its own answer: she may be private since");
  assert.ok(tickerTrade({ ...fill, position: undefined }, byTrade)?.who.name.startsWith("0x12"), "and a fill nobody can be asked about stays an address");
  assert.equal(tickerTrade({ ...fill, actor: null }, { trades: new Map(), naming: true })?.who.name, "A trader", "a fill that names no wallet names no one");
  assert.ok(tickerTrade(fill, { trades: new Map(), naming: true })?.who.name.startsWith("0x12"), "with nobody known the pill is as it was");
});

test("ticker: an alias keeps its animation and a second physical fill can take its place", () => {
  const aggregate = { id: "43:1:4294967295:0", expiresAt: 8_000, coin: coin(), side: "buy" as const, atMs: 42, actor: null, amount: 12, pay: "SUI", big: false };
  const actor = "0x" + "1".repeat(64);
  const converted = latestHomeTickerTrade(aggregate, { ...aggregate, actor, amount: 10, big: true, expiresAt: 9_000, position: "43:1:3:0" });
  assert.equal(converted?.id, aggregate.id);
  assert.equal(converted?.actor, actor);
  assert.equal(converted?.expiresAt, 8_000);
  assert.equal(converted?.amount, 10);
  assert.equal(converted?.big, aggregate.big, "the current cue retains its animation");
  const fees = { quote: "1", meme: "0", quoteDecimals: 9, quoteSymbol: "SUI" };
  const enriched = latestHomeTickerTrade(converted, { ...aggregate, position: "43:1:3:0", fees });
  assert.equal(enriched?.fees, fees, "a matching positioned fill can add its fee later");
  assert.equal(enriched?.amount, 10);
  const secondFill = { ...aggregate, id: "43:1:4:0", side: "sell" as const, amount: 2, actor };
  assert.equal(latestHomeTickerTrade(enriched, secondFill), secondFill);
});

test("ticker: a corrected amount brings its own dollars, or none", () => {
  const early = { id: "43:1:4294967295:0", expiresAt: 8_000, coin: coin(), side: "buy" as const, atMs: 42, actor: null, amount: 10, pay: "SUI", usd: "32", big: false };
  const position = "43:1:3:0";
  const after = (...reports: readonly Partial<HomeTickerTrade>[]) => {
    const { amount, usd } = reports.reduce<HomeTickerTrade>((now, report) => latestHomeTickerTrade(now, { ...early, usd: undefined, ...report })!, early);
    return [amount, usd];
  };
  const guess = { ...early, early: true as const };
  assert.deepEqual([latestHomeTickerTrade(guess, { ...early, position, usd: undefined })].map((now) => [now?.amount, now?.usd, now?.early]), [[10, undefined, undefined]], "the committed trade has no dollars, so the estimate's go too");
  assert.equal(latestHomeTickerTrade(guess, { ...guess, usd: undefined })?.usd, "32", "another early report keeps them");
  assert.deepEqual(after({ position, amount: 6, usd: "19.2" }), [6, "19.2"]);
  assert.deepEqual(after({ position, amount: 6 }), [6, undefined], "the old amount's dollars are not its own");
  assert.deepEqual(after({ position, amount: 6, usd: null }, { position, amount: 6, usd: "19.2" }), [6, "19.2"], "its dollars can come later");
  assert.deepEqual(after({ position, usd: "31" }), [10, "31"], "only the dollars were corrected");
  assert.deepEqual(after({ position }), [10, "32"], "the same amount keeps them");
  const committed = latestHomeTickerTrade(guess, { ...early, position, usd: undefined });
  assert.equal(latestHomeTickerTrade(committed, guess)?.usd, undefined, "an estimate that comes after says nothing");
  assert.deepEqual(after({ position, amount: 6, usd: "19.2" }, { amount: 10, usd: "32" }), [6, "19.2"], "a preliminary report never undoes the indexed one");
});

test("pay atoms: decimals per pay coin; junk is null", () => {
  assert.equal(payAtoms("1.5", "sui"), 1_500_000_000n);
  assert.equal(payAtoms("5", "usdc"), 5_000_000n);
  assert.equal(payAtoms("0.1234567891", "sui"), 123_456_789n, "extra digits are cut");
  assert.equal(payAtoms("abc", "sui"), null);
});

test("row ⚡: off while trading is off; enough only fails on a known short balance", () => {
  assert.equal(rowBuy(coin(), QUICK, NOW, false, null), null);
  const unknown = rowBuy(coin(), QUICK, NOW, true, null);
  assert.equal(unknown?.route, "curve");
  assert.equal(unknown?.curveQuoteType, "0x2::sui::SUI");
  assert.deepEqual(unknown?.pill, { amount: "2", coin: "SUI", enough: true, held: null, signs: true }, "no balance read yet, so nothing to say about one");
  const short = rowBuy(coin(), QUICK, NOW, true, { sui: "1000000000", usdc: "0" });
  assert.deepEqual(short?.pill, { amount: "2", coin: "SUI", enough: false, routes: true, held: "1.00", signs: true }, "1 SUI held, 2 wanted: another wallet coin may pay");
  assert.equal(rowBuy(coin(), QUICK, NOW, true, { sui: "2000000000", usdc: "0" })?.pill.enough, true);
  assert.equal(rowBuy(coin(), QUICK, NOW, true, { sui: "900000", usdc: "0" })?.pill.held, "under 0.01", "a real holding never reads as nothing");
  assert.equal(rowBuy(coin(), { ...QUICK, balancesHidden: true }, NOW, true, { sui: "1000000000", usdc: "0" })?.pill.held, "••••", "a hidden balance stays hidden in the words too");
  assert.equal(rowBuy(coin({ quote: { symbol: "DEEP", type: "0xd::deep::DEEP" } }), QUICK, NOW, true, null)?.pill.coin, "SUI");
});

test("row ⚡ signs for a curve buy and a swap, never for a presale join, which only opens its sheet", () => {
  const sale = { start_ms: NOW - 1, end_ms: NOW + 60_000 };
  const join = rowBuy(coin({ presale_id: "0xsale", launch_id: null, curve: null, lifecycle: "open", sale }), QUICK, NOW, true, null);
  assert.equal(join?.route, "join");
  assert.equal(join?.pill.signs, false);
  const swap = rowBuy(coin({ launch_id: null, curve: null, lifecycle: "migrated" }), QUICK, NOW, true, null);
  assert.equal(swap?.route, "swap");
  assert.equal(swap?.pill.signs, true);
});

test("a presale ⚡ is never short on its own coin: the join sheet pays from whichever coin covers it", () => {
  const sale = { start_ms: NOW - 1, end_ms: NOW + 60_000 };
  const join = rowBuy(coin({ presale_id: "0xsale", launch_id: null, curve: null, lifecycle: "open", sale }), QUICK, NOW, true, { sui: "1000000000", usdc: "0" });
  assert.equal(join?.route, "join");
  assert.deepEqual(join?.pill, { amount: "2", coin: "SUI", enough: true, held: "1.00", signs: false }, "1 SUI held, 2 wanted: still enabled");
  // Its words say join, never top up, on desktop, phone and the tip.
  assert.equal(desktopLabel(join!.pill, "Tidal"), "Join the Tidal presale with 2 SUI");
  assert.equal(phoneLabel(join!.pill, "Tidal"), "Join the Tidal presale with 2 SUI");
  assert.deepEqual(quickBuyTip(join!.pill, true), { say: "Join the presale with 2 SUI" });
  for (const text of [desktopLabel(join!.pill, "Tidal"), phoneLabel(join!.pill, "Tidal"), quickBuyTip(join!.pill, true).say]) assert.doesNotMatch(text, /Top up/);
  // A trade still spends the ⚡ coin, so it stays short when that balance is known and low.
  assert.equal(quickBuyEnough("join", "0", 2_000_000_000n), true);
  assert.equal(quickBuyEnough("curve", "0", 2_000_000_000n), false);
  assert.equal(quickBuyEnough("swap", undefined, 2_000_000_000n), true, "an unread balance never blocks");
});

test("trending: Gainers sorts by the move; other sorts keep the read's order; unknown sort falls back", () => {
  const rows = [{ id: "a", c: 1 }, { id: "b", c: null }, { id: "c", c: 9 }];
  assert.deepEqual(trendingRows(rows, "gainers", (row) => row.c).map((row) => row.id), ["c", "a", "b"]);
  assert.equal(trendingRows(rows, "marketCap", (row) => row.c), rows);
  assert.equal(trendingSort("nope"), "trending");
  assert.equal(trendingSort("constructor"), "trending", "an inherited name is not a sort");
  assert.equal(trendingSort("marketCap"), "marketCap");
});

test("trending: a List header's sort ranks Trending's read by its figure, rows with no value last, ties in read order", () => {
  const rows = [{ id: "a", v: 2 }, { id: "b", v: null }, { id: "c", v: 9 }, { id: "d", v: null }, { id: "e", v: 2 }];
  for (const sort of ["tx", "net", "top10", "dev"]) {
    assert.deepEqual(trendingRows(rows, sort, (row, by) => (assert.equal(by, sort), row.v)).map((row) => row.id), ["c", "a", "e", "b", "d"], sort);
  }
  assert.equal(trendingRows(rows, "trending", (row) => row.v), rows, "Trending keeps the read's order");
  assert.equal(trendingRows(rows, "volume", (row) => row.v), rows, "the read already comes by volume");
});

test("phone: a List header's sort has no chip, so the phone reads it as Trending", () => {
  for (const sort of ["volume", "tx", "net", "top10", "dev"]) assert.equal(chipSort(sort), "trending", sort);
  assert.equal(chipSort("gainers"), "gainers");
  // Grid has no headers: a List header's sort leaves it in its chip's order; the List keeps it.
  assert.equal(viewSort("grid", "gainers", "net"), "gainers", "Gainers picked in Grid survives a List Net press");
  assert.equal(viewSort("list", "gainers", "net"), "net", "the List ranks by its header");
  assert.equal(viewSort("list", "gainers", null), "gainers", "with no header sort the List shows the chip");
  assert.equal(viewSort("grid", "dev"), "trending", "an old saved header sort in the chip reads as Trending");
});

test("quick buy sheet: the board's balances, hint, short line and receipt", () => {
  const wallet = { sui: { units: 140.1, usd: 507.162 }, usdc: { units: 1930.12, usd: 1930.12 } };
  const atoms = { sui: "140100000000", usdc: "1930120000" };
  const ten = quickBuySheetView("10", { pay: "sui", percents: DEFAULT_PERCENTS }, wallet, atoms);
  assert.deepEqual(ten.balances, { SUI: "140.10", USDC: "1,930.12" });
  assert.deepEqual([ten.low, ten.note, ten.receipt], [false, null, { each: "$36.20", left: "14" }]);
  assert.deepEqual(quickBuySheetView("", { pay: "sui", percents: DEFAULT_PERCENTS }, wallet, atoms).note, { text: "Enter an amount.", low: false });
  assert.equal(quickBuySheetView("", { pay: "sui", percents: DEFAULT_PERCENTS }, wallet, atoms).receipt, null);
  const short = quickBuySheetView("200", { pay: "sui", percents: DEFAULT_PERCENTS }, wallet, atoms);
  assert.deepEqual([short.low, short.note, short.receipt], [true, { text: "Not enough SUI. Lower the amount or switch coin.", low: true }, null]);
  assert.deepEqual(quickBuySheetView("25", { pay: "usdc", percents: DEFAULT_PERCENTS }, wallet, atoms).receipt, { each: "$25.00", left: "77" });
  for (const odd of ["1e-3", "-5", "1,2,3", "1 2", "1234567890"]) {
    const { low, note, receipt } = quickBuySheetView(odd, { pay: "sui", percents: DEFAULT_PERCENTS }, wallet, atoms);
    assert.deepEqual([low, note?.low, receipt], [true, true, null], odd);
    assert.match(note!.text, /Enter a positive amount/);
  }
  // Astra, 2026-12-31: with "2." in the field the receipt said $2.00 while 7 stayed saved.
  const half = quickBuySheetView("2.", { pay: "usdc", percents: DEFAULT_PERCENTS }, wallet, atoms);
  assert.deepEqual([half.low, half.note, half.receipt], [false, { text: "Finish the amount, or remove the point.", low: false }, null]);
  const dime = quickBuySheetView("0.10", { pay: "usdc", percents: DEFAULT_PERCENTS }, { ...wallet, usdc: { units: 0.3, usd: 0.3 } }, { ...atoms, usdc: "300000" });
  assert.deepEqual(dime.receipt, { each: "$0.10", left: "3" }, "0.3 holds 0.1 three times");
  assert.deepEqual(quickBuySheetView("0.000001", { pay: "usdc", percents: DEFAULT_PERCENTS }, wallet, atoms).receipt, { each: "< $0.01", left: "1930120000" });
  const unknown = quickBuySheetView("10", { pay: "sui", percents: DEFAULT_PERCENTS }, null, null);
  assert.deepEqual([unknown.low, unknown.receipt, unknown.balances.SUI], [false, null, null], "no wallet read yet: no red line, no receipt");
});

test("quick buy sheet: presets are your percents and Max of the balance, each the amount it fills in", () => {
  const wallet = { sui: { units: 140.1, usd: 507.162 }, usdc: { units: 0.09, usd: 0.09 } };
  const presets = (pay: "sui" | "usdc", atoms: Readonly<{ sui: string; usdc: string }> | null, percents: QuickPercents = DEFAULT_PERCENTS) => quickBuySheetView("1", { pay, percents }, wallet, atoms).presets;
  assert.deepEqual(presets("sui", { sui: "140100000000", usdc: "90000" }), [
    { label: "25%", amount: "35.025" }, { label: "50%", amount: "70.05" }, { label: "75%", amount: "105.075" }, { label: "Max", amount: "140.1" },
  ]);
  assert.deepEqual(presets("usdc", { sui: "0", usdc: "90000" }).map((preset) => preset.amount), ["0.02", "0.04", "0.06", "0.09"], "cents, as the bolt spends them");
  assert.equal(presets("sui", { sui: "1234567891", usdc: "0" }).at(-1)!.amount, "1.234567", "Max is the whole balance, cut to the six places a bolt keeps");
  assert.deepEqual(presets("sui", { sui: "0", usdc: "0" }).map((preset) => preset.amount), [null, null, null, null], "nothing held: nothing to pick");
  assert.deepEqual(presets("sui", null).map((preset) => preset.label), ["25%", "50%", "75%", "Max"], "no balance read yet: the shares show, none pickable");
  assert.equal(presets("sui", null).every((preset) => preset.amount === null), true);
  assert.deepEqual(presets("usdc", { sui: "0", usdc: "1930120000" }).map((preset) => preset.amount), ["482.53", "965.06", "1447.59", "1930.12"]);
  assert.deepEqual(presets("usdc", { sui: "0", usdc: "20000" }).map((preset) => preset.amount), ["0.005", "0.01", null, "0.02"], "a share that comes to the amount before it is not pickable, so one tap lights one chip");
  assert.deepEqual(presets("sui", { sui: "140100000000", usdc: "0" }, [33, 10, 90]).map((preset) => [preset.label, preset.amount]), [["33%", "46.233"], ["10%", "14.01"], ["90%", "126.09"], ["Max", "140.1"]], "the trader's own percents, as on every trade form");
  assert.deepEqual(presets("usdc", { sui: "0", usdc: "20000" }, [75, 25, 50]).map((preset) => preset.amount), ["0.01", "0.005", null, "0.02"], "in any order, one tap lights one chip");
});

test("phone Home offers Sell on a tradable coin, in either view", () => {
  const buy = (route: string) => ({ route }) as unknown as Parameters<typeof rowSell>[0];
  assert.equal(rowSell(buy("curve")), true);
  assert.equal(rowSell(buy("swap")), true);
  assert.equal(rowSell(buy("join")), false);
  assert.equal(rowSell(null), false);
});

test("the ticker shows a return only for the exact curve sell, never another trade by that wallet", () => {
  const fill = { id: "150:2:3:0", position: "150:2:3:0", expiresAt: 8_000, coin: coin(), atMs: NOW, actor: "0x1234", amount: 12, pay: "SUI", big: false, side: "sell", venue: "blast_curve" } as const;
  const sellReturn = { costAtoms: "4", proceedsAtoms: "12" };
  const names = { trades: new Map(), naming: true, returns: new Map([[fill.position, sellReturn]]) };
  assert.deepEqual(tickerTrade(fill, names)?.sellReturn, sellReturn);
  assert.equal(tickerTrade({ ...fill, position: "150:2:4:0" }, names)?.sellReturn, undefined);
  assert.equal(tickerTrade({ ...fill, position: undefined }, names)?.sellReturn, undefined);
  assert.equal(tickerTrade({ ...fill, side: "buy" }, names)?.sellReturn, undefined);
  assert.equal(tickerTrade({ ...fill, venue: "bluefin" }, names)?.sellReturn, undefined);
});

test("Positions says what every coin in it is worth, holds its room while they load and hides with the balances", () => {
  type Input = Parameters<typeof positionsWorth>[0];
  const coins = [{ value_usd: "1200.4" }, { value_usd: "88.6" }, { value_usd: "0.04" }, { value_usd: null }] as unknown as Input["coins"];
  const wallet = { coins, hidden: false, holdingsCurrent: true, holdingsMessage: undefined, state: { status: "ready", summary: {} } } as unknown as Input;
  assert.equal(positionsWorth(wallet), "$1.3K*", "one coin has no price");
  assert.equal(positionsWorth({ ...wallet, coins: coins!.slice(0, 3) }), "$1.3K");
  assert.equal(positionsWorth({ ...wallet, coins: coins!.slice(2, 3) }), "$0.04", "its row says so too");
  assert.equal(positionsWorth({ ...wallet, coins: coins!.slice(3) }), undefined, "nothing priced is unknown, not $0");
  assert.equal(positionsWorth({ ...wallet, coins: coins!.slice(0, 3), hidden: true }), "••••");
  assert.equal(positionsWorth({ ...wallet, coins: coins!.slice(0, 3), holdingsCurrent: false }), "$1.3K*", "a balance newer than the coins: they may be sold");
  assert.equal(positionsWorth({ ...wallet, coins: null }), null);
  assert.equal(positionsWorth({ ...wallet, coins: null, holdingsMessage: "Holdings unavailable" }), undefined);
});
