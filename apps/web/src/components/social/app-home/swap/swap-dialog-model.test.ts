import assert from "node:assert/strict";
import { installCoinCatalog, withSitePictures } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import test from "node:test";

import type { WalletCoinView } from "../../coins/coin-model.ts";
import { tradableCoinView } from "../../coins/swap-model.ts";
import { PRICE_FAILED } from "../../trade/trade-ticket.ts";
import { openPresaleOf, presaleOf } from "../../coins/pay-route.ts";
import type { TradeBlock } from "../../trade/trade-ticket.ts";
import {
  actionView, canPress, choosePair, openingPair, parseSwapSlippage, payBalance, pickedCoin, pickerView, portfolioCoinViews, quickPicks, suiCoin, swapCoinOf, swapKind, swapTitle, usdFigure, usdcCoin, withRecent,
  type ControlsState, type SwapMarket,
  affordsOpening,
} from "./swap-dialog-model.ts";

const tradeCoin = (symbol: string) => ({ coin_type: `0x${symbol.length.toString(16)}a::${symbol.toLowerCase()}::${symbol}`, symbol, name: symbol, decimals: 6, icon_url: null, usd_price: null, presale_id: null });
const coin = (symbol: string, atoms = 0n, value: number | null = null): WalletCoinView => ({ ...tradableCoinView(tradeCoin(symbol)), atoms, amount: Number(atoms) / 1e6, value });
const STONE = coin("STONE");
const market = (symbol: string, change: string, column: SwapMarket["column"] = "new"): SwapMarket => ({ coin: tradeCoin(symbol), column, marketCap: "$40.6K", price: "$0.01", change: { text: change, dir: change.startsWith("+") ? "up" : "down" } });

const idle: ControlsState = { cta: { label: "Buy STONE", enabled: true, busy: false, action: "trade" }, successful: false,
  waiting: false, review: null, quoteError: null, reading: false,
  rows: { facts: { minimum: null, blastFee: null, network: null, rate: null, slippage: null, route: null } } };

test("kind and title follow the coins: buy a coin, sell a coin, else swap", () => {
  assert.equal(swapKind({ pay: suiCoin(), get: STONE }), "buy");
  assert.equal(swapKind({ pay: STONE, get: suiCoin() }), "sell");
  assert.equal(swapKind({ pay: suiCoin(), get: usdcCoin() }), "swap");
  assert.equal(swapTitle({ pay: suiCoin(), get: STONE }, null), "Buy STONE");
  assert.equal(swapTitle({ pay: STONE, get: suiCoin() }, null), "Sell STONE");
  assert.equal(swapTitle({ pay: suiCoin(), get: null }, null), "Swap");
  assert.equal(swapTitle({ pay: suiCoin(), get: STONE }, "pay"), "Pay with");
  assert.equal(swapTitle({ pay: suiCoin(), get: STONE }, "get"), "Select coin");
});

test("openers: Swap pays SUI with nothing to get, Buy gets the coin, Sell pays it for SUI", () => {
  assert.deepEqual(openingPair({}, []), { pay: suiCoin(), get: null });
  assert.equal(openingPair({ to: tradeCoin("STONE") }, []).get?.symbol, "STONE");
  const sell = openingPair({ from: tradeCoin("STONE") }, [coin("STONE", 5_000_000n, 3)]);
  assert.equal(sell.pay.atoms, 5_000_000n, "a held coin keeps its balance");
  assert.equal(sell.get?.coinType, suiCoin().coinType);
});

test("the same-coin rule: picking the other side's coin swaps the two", () => {
  const pair = { pay: suiCoin(), get: STONE };
  assert.deepEqual(choosePair(pair, "pay", STONE), { pair: { pay: STONE, get: suiCoin() }, clear: true });
  assert.deepEqual(choosePair(pair, "get", suiCoin()), { pair: { pay: STONE, get: suiCoin() }, clear: true });
  assert.deepEqual(choosePair({ pay: suiCoin(), get: null }, "get", suiCoin()), { pair: { pay: usdcCoin(), get: suiCoin() }, clear: true });
  assert.deepEqual(choosePair({ pay: usdcCoin(), get: null }, "get", usdcCoin()), { pair: { pay: suiCoin(), get: usdcCoin() }, clear: true });
  assert.deepEqual(choosePair(pair, "get", usdcCoin()), { pair: { pay: suiCoin(), get: usdcCoin() }, clear: false });
  assert.deepEqual(choosePair(pair, "pay", usdcCoin()), { pair: { pay: usdcCoin(), get: STONE }, clear: true });
});

test("recent keeps four, newest first, without repeats", () => {
  const list = ["A", "B", "C", "D", "E"].map((s) => coin(s)).reduce(withRecent, [] as readonly WalletCoinView[]);
  assert.deepEqual(list.map((c) => c.symbol), ["E", "D", "C", "B"]);
  assert.deepEqual(withRecent(list, list[2]!).map((c) => c.symbol), ["C", "E", "D", "B"]);
});

test("a recent coin keeps nothing of what a wallet held of it", () => {
  const [kept] = withRecent([], { ...coin("A"), atoms: 5n, amount: 5, value: 10 });
  assert.deepEqual([kept!.atoms, kept!.amount, kept!.value], [0n, 0, null]);
});

test("picker groups eligible markets by category and keeps base shortcuts separate", () => {
  const held = [coin("AUG", 1n, 4298), coin("DUST", 1n, 0.5), coin("STONE", 1n, 2677)];
  const markets = [
    market("MOON", "+15.2%"), market("STONE", "+2.9%"), market("PRISM", "+16.1%", "graduated"), market("ZEST", "−13.7%", "graduating"),
    { ...market("USDC", "+40%"), coin: { ...tradeCoin("USDC"), coin_type: usdcCoin().coinType } },
  ];
  const view = pickerView({ side: "pay", query: "", current: suiCoin().coinType, opposite: null, recent: [STONE], held, markets, trending: [markets[1]!, markets[0]!, markets[4]!, markets[2]!], results: null, hidden: false });
  assert.deepEqual(view.groups.filter((g) => g.id !== "ecosystem").map((g) => [g.title, g.rows.map((r) => r.coin.symbol)]), [
    ["Trending", ["MOON", "PRISM"]], ["New", ["MOON", "STONE"]], ["Graduating", ["ZEST"]], ["Graduated", ["PRISM"]],
    ["Recent", ["STONE"]], ["Yours", ["AUG", "STONE"]], ["Memes", ["MOON", "STONE", "PRISM", "ZEST"]],
  ]);
  assert.ok(view.groups.find(({ id }) => id === "ecosystem")?.rows.some(({ coin }) => coin.symbol === "BROOK"));
  assert.deepEqual(view.chips.map((c) => [c.coin.symbol, c.current]), [["SUI", true], ["USDC", false]]);
  assert.equal(view.groups.find(({ id }) => id === "yours")?.rows[0]?.label, "AUG, AUG, you hold $4,298");
  assert.equal(view.groups[0]!.rows[0]!.label, "MOON, MOON, market cap $40.6K, +15.2%");
});

test("the picker checks the original community coin, not a copy of its ticker", () => {
  const type = listedType("BELL");
  const recorded = market("BELL", "+3%");
  const real = { ...recorded, change: { ...recorded.change!, period: "3h" }, coin: { ...tradeCoin("BELL"), coin_type: type } };
  const copy = { ...market("BELL", "+9%"), coin: { ...tradeCoin("BELL"), coin_type: type.replace(/^0x[^:]+/, "0x1") } };
  const view = pickerView({ side: "get", query: "", current: null, opposite: null, recent: [], held: [], markets: [real, copy], trending: [real, copy], results: null, hidden: false });
  const label = "BELL, BELL, market cap $40.6K";
  const said = [[true, undefined, `${label}, +3% 3h, Verified community`], [false, "This is not the BELL listed on Blast", `${label}, +9%, Unverified`]];
  assert.deepEqual(view.groups[0]!.rows.map((row) => [row.coin.verifiedCommunity, row.coin.warning, row.label]), said);
  assert.deepEqual(view.hot?.map((card) => [!!card.verified, card.warning, card.label]), said, "a Hot card says what its row says");
  assert.deepEqual(view.groups[0]!.rows.map((row) => row.sub), ["+3% 3h", "+9%"], "a move that covers less than a day says so");
});

test("picker search: results, else the no-match state once the route answered", () => {
  const found = pickerView({ side: "get", query: "sto", current: null, opposite: null, recent: [], held: [], markets: [], trending: [], results: [STONE], hidden: false });
  assert.deepEqual(found.groups.map((g) => [g.title, g.rows.map((r) => r.coin.symbol)]), [["Results", ["STONE"]]]);
  assert.equal(pickerView({ side: "get", query: "zzz", current: null, opposite: null, recent: [], held: [], markets: [], trending: [], results: null, hidden: false }).empty, false, "still asking");
  assert.equal(pickerView({ side: "get", query: "zzz", current: null, opposite: null, recent: [], held: [], markets: [], trending: [], results: [], hidden: false }).empty, true);
});

test("a search lists the checked coin above its copy on Home, each with its own figures", () => {
  const copy = market("MOON", "+9%");
  const real = { ...tradeCoin("MOON"), coin_type: `0x${"77".repeat(32)}::moon::MOON`, verified_team: true as const };
  const view = pickerView({
    side: "get", query: "moon", current: null, opposite: null, recent: [], held: [], markets: [copy], trending: [], hidden: false,
    results: [tradableCoinView(real)], resultFigures: [{ coin: real, marketCap: "$2M", price: null, change: null }],
  });
  assert.deepEqual(view.groups[0]!.rows.map(({ coin, top }) => [coin.key, coin.verified, top]), [[real.coin_type, true, "$2M"], [copy.coin.coin_type, false, "$40.6K"]]);
});

test("a checked coin from Home's lists keeps its check on the side you sell", () => {
  const checked = { ...market("STONE", "+2%"), verified: true };
  const pair = { pay: suiCoin(), get: null };
  const picked = pickedCoin(STONE.coinType, pair, { held: [], recent: [], markets: [checked], results: null })!;
  assert.equal(swapCoinOf(choosePair({ pay: suiCoin(), get: picked }, "get", suiCoin()).pair.pay).verified, true);
});

test("ineligible local search matches leave space for eligible server results in order", () => {
  const markets = Array.from({ length: 12 }, (_, index) => {
    const row = market(`MOON${index}`, "+1%");
    return { ...row, coin: { ...row.coin, launch_id: `curve${index}` } };
  });
  const first = coin("MOONARENA");
  const second = coin("MOONBAY");
  const view = pickerView({
    side: "get", query: "moon", current: null, opposite: second.coinType, oppositeQuote: first.coinType,
    recent: [], held: [], markets, trending: [], results: [first, first, second], hidden: false,
  });
  assert.deepEqual(view.groups.map(({ title, rows }) => [title, rows.map(({ coin }) => coin.symbol)]), [
    ["Results", ["MOONARENA", "MOONBAY"]],
  ]);
});

test("Trending exposes loading and retry without hiding available picker groups or rows", () => {
  const input = {
    side: "get" as const, query: "", current: null, opposite: null, recent: [], held: [],
    markets: [market("STONE", "+2%"), market("ZEST", "+3%", "graduating")], trending: [], results: [], hidden: false,
  };
  const loading = { fetching: true, waiting: false, message: null };
  const pending = pickerView({ ...input, trendingFeedback: loading });
  assert.deepEqual(pending.groups.filter(({ id }) => id !== "ecosystem").map(({ id, rows }) => [id, rows.map(({ coin }) => coin.symbol)]), [
    ["trending", []], ["new", ["STONE"]], ["graduating", ["ZEST"]], ["memes", ["STONE", "ZEST"]],
  ]);
  assert.deepEqual(pending.trendingFeedback, loading);
  const retry = { fetching: false, waiting: true, message: "Too many requests. Code: rate_limited." };
  const ranked = [market("PRISM", "+6%", "graduated")];
  const cached = pickerView({ ...input, trending: ranked, trendingFeedback: retry });
  assert.equal(cached.groups[0]?.rows[0]?.coin.symbol, "PRISM");
  assert.deepEqual(cached.trendingFeedback, retry);
  const search = pickerView({ ...input, query: "stone", trendingFeedback: retry });
  assert.deepEqual(search.groups.map(({ id }) => id), ["results"]);
  assert.equal(search.trendingFeedback, undefined);
});

test("either base shortcut can be selected without a balance or a quick-pick entry", () => {
  const pair = { pay: suiCoin(), get: STONE };
  const input = { held: [], recent: [], markets: [], results: [] };
  const usdc = pickedCoin(usdcCoin().coinType, pair, input);
  assert.equal(usdc, usdcCoin());
  assert.deepEqual(choosePair(pair, "pay", usdc!), { pair: { pay: usdcCoin(), get: STONE }, clear: true });
  assert.equal(pickedCoin(suiCoin().coinType, { pay: usdcCoin(), get: STONE }, input), suiCoin());
});

test("a launch in the ranking remains discoverable while the route is unresolved", () => {
  const moon = market("MOON", "+1%");
  const curve = { ...moon, coin: { ...moon.coin, launch_id: "curve" } };
  const input = { side: "get" as const, query: "moon", current: null, recent: [], held: [], markets: [curve], trending: [], results: [tradableCoinView(curve.coin)], hidden: false };
  assert.equal(pickerView({ ...input, opposite: STONE.coinType }).groups[0]?.rows[0]?.coin.symbol, "MOON");
  assert.equal(pickerView({ ...input, opposite: suiCoin().coinType }).groups[0]?.rows[0]?.coin.symbol, "MOON");
});

test("only a confirmed curve restricts the base shortcuts", () => {
  const marketRow = market("STONE", "+1%");
  const marketStone = { ...marketRow, coin: { ...marketRow.coin, launch_id: "curve" } };
  const input = {
    side: "pay" as const, query: "", current: usdcCoin().coinType, opposite: STONE.coinType,
    recent: [], held: [], markets: [], trending: [], results: [], hidden: false,
  };
  assert.deepEqual(pickerView({ ...input, markets: [marketStone] }).chips.map(({ coin }) => coin.symbol), ["SUI", "USDC"]);
  assert.deepEqual(pickerView({ ...input, oppositeQuote: usdcCoin().coinType }).chips.map(({ coin }) => coin.symbol), ["USDC"]);
});

test("valid slippage becomes exact basis points and invalid values cannot quote", () => {
  for (const [draft, bps] of [["0.5", 50], [".01", 1], ["1.25", 125], ["5.", 500]] as const) {
    assert.equal(parseSwapSlippage(draft), bps);
  }
  for (const draft of ["", "0", "0.001", "5.01", "-1", "1e0", "1%", "1,00"]) {
    assert.equal(parseSwapSlippage(draft), null);
  }
});

test("quick picks leave out the pay coin and follow the first three eligible Trending ranks", () => {
  const unsupported = market("SKIP", "+95%");
  const ranked = [unsupported, market("PRISM", "+16%"), market("DRIFT", "-10%"), market("MOON", "+38%"), market("DUST", "+20%")];
  const picks = quickPicks(suiCoin(), ranked, [], (coinType) => coinType !== unsupported.coin.coin_type);
  assert.deepEqual(picks.map((coin) => coin.symbol), ["USDC", "PRISM", "DRIFT", "MOON"]);
});

test("the button: select, enter, not enough, busy, done", () => {
  const buy = { pay: suiCoin(), get: STONE };
  assert.deepEqual(actionView({ pay: suiCoin(), get: null }, idle).action, { verb: "Swap", block: { reason: "Select a coin", field: "get" } });
  const ready = actionView(buy, idle);
  assert.deepEqual(ready.action, { verb: "Buy STONE", buys: true });
  assert.equal(canPress(ready.action), true);
  const repriced = actionView(buy, { ...idle, review: { verb: "Price changed. Confirm buy", priceChanged: true } });
  assert.deepEqual(repriced.action, { verb: "Price changed. Confirm buy", buys: true });
  assert.equal(canPress(repriced.action), true);
  const declined = actionView(buy, { ...idle, quoteError: "You didn’t confirm it.", cancelled: true });
  assert.deepEqual([declined.error, declined.notice], [null, "You didn’t confirm it."], "a no in the wallet is no error");
  const empty = actionView(buy, { ...idle, cta: { ...idle.cta, enabled: false, block: { reason: "Enter an amount", field: "pay" } } });
  assert.deepEqual(empty, { action: { verb: "Buy STONE", block: { reason: "Enter an amount", field: "pay" } }, error: null, notice: null });
  assert.equal(canPress(empty.action), false);
  const short = actionView(buy, { ...idle, cta: { ...idle.cta, enabled: false, block: { reason: "Not enough SUI", tone: "wrong", field: "pay" } } });
  assert.deepEqual(short, { action: { verb: "Buy STONE", block: { reason: "Not enough SUI", tone: "wrong", field: "pay" } }, error: null, notice: null }, "said once, on the button");
  const off = (block?: TradeBlock, quoteError: string | null = null) => actionView(buy, { ...idle, quoteError, cta: { ...idle.cta, enabled: false, ...(block && { block }) } }).action;
  assert.deepEqual(off(), { verb: "Buy STONE", waiting: true }, "a quote on its way gives no reason");
  const unread = { ...idle, cta: { ...idle.cta, enabled: false, block: { reason: "Your wallet could not load", tone: "wrong" as const } } };
  const retryBalance = () => undefined;
  assert.deepEqual(actionView(buy, { ...unread, retryBalance }).action.block, { reason: "Balance didn’t load. Try again", fix: retryBalance });
  const retryPrice = () => undefined;
  const unpriced = { ...idle, quoteError: "Couldn’t get a price. Try again.", cta: { ...idle.cta, enabled: false, block: PRICE_FAILED } };
  assert.deepEqual(actionView(buy, { ...unpriced, retryPrice }).action.block, { reason: "Price didn’t load. Try again", fix: retryPrice });
  assert.equal(off(undefined, "Couldn’t get a price. Try again.").block?.reason, "Can’t trade right now", "the line has the details");
  const rereading = actionView(buy, { ...idle, quoteError: "Not enough USDC.", inBalancePending: true, cta: { ...idle.cta, enabled: false } });
  assert.deepEqual(rereading.action, { verb: "Buy STONE", waiting: true }, "a balance read again may clear the failure");
  for (const action of [off({ reason: "x" }), off()]) assert.equal(canPress(action), false);
  const busy = actionView(buy, { ...idle, cta: { ...idle.cta, busy: true } }).action;
  assert.deepEqual(busy, { verb: "Buy STONE", working: "Buying…" });
  const bought = actionView(buy, { ...idle, successful: true }).action;
  assert.deepEqual(bought, { verb: "Buy STONE", done: "Bought" });
  assert.deepEqual([canPress(busy), canPress(bought)], [false, false], "one press, one trade");
  assert.equal(actionView({ pay: suiCoin(), get: usdcCoin() }, idle).action.verb, "Swap");
});

const NOTHING_PICKED = { pay: suiCoin(), get: null };
const PRESALE = { ...tradeCoin("RAISE"), presale_id: `0x${"7a".repeat(32)}`, in_presale: true, quote_symbol: "USDC", quote_type: usdcCoin().coinType } as const;

test("a coin still in presale is found and says so, wherever the picker offers something to buy", () => {
  const raise = tradableCoinView(PRESALE);
  const list = { side: "get", query: "raise", current: null, opposite: null, recent: [], held: [], markets: [], trending: [], results: [raise], hidden: false } as const;
  const row = pickerView(list).groups[0]!.rows[0]!;
  assert.deepEqual([row.presale, row.top, row.sub, row.label], [true, null, "", "RAISE, RAISE, in presale"]);
  assert.deepEqual(openPresaleOf(pickedCoin(raise.coinType, NOTHING_PICKED, list)), { presaleId: PRESALE.presale_id, venue: "", trading: false, inPresale: true, quoteSymbol: "USDC", quoteType: usdcCoin().coinType, multiple: null });
  const recent = pickerView({ ...list, query: "", recent: [raise], results: null }).groups.find(({ id }) => id === "recent");
  assert.equal(recent?.rows[0]?.presale, true, "one already looked at still says so");
  // The wallet's own read of a held coin does not say it is in presale; the coins route's answer does.
  const held = { ...raise, atoms: 5_000_000n, value: 2, presale: null };
  assert.equal(openPresaleOf(pickedCoin(raise.coinType, NOTHING_PICKED, { ...list, held: [held] }))?.presaleId, PRESALE.presale_id);
});

test("a coin whose presale has not opened, or is over, is found and says it does not trade; a fresh search clears the mark of one that launched", () => {
  const list = { side: "get", query: "raise", current: null, opposite: null, recent: [], held: [], markets: [], trending: [], hidden: false } as const;
  const waiting = tradableCoinView({ ...PRESALE, in_presale: false });
  const row = pickerView({ ...list, results: [waiting] }).groups[0]!.rows[0]!;
  assert.deepEqual([row.presale, row.sub, row.label], [undefined, "Not trading", "RAISE, RAISE, not trading"]);
  assert.equal(presaleOf(pickedCoin(waiting.coinType, NOTHING_PICKED, { ...list, results: [waiting] }))?.presaleId, PRESALE.presale_id);
  // Picked while it was in presale; the search says it trades now.
  const launched = { ...tradeCoin("RAISE"), presale_id: PRESALE.presale_id };
  const picked = pickedCoin(waiting.coinType, NOTHING_PICKED, { ...list, recent: [tradableCoinView(PRESALE)], held: [{ ...tradableCoinView(PRESALE), atoms: 5n }], results: [tradableCoinView(launched)] });
  assert.equal(presaleOf(picked), null);
});

test("a presale pays for nothing, so only one the trader holds is offered to pay with", () => {
  const raise = tradableCoinView(PRESALE);
  const list = { side: "pay", query: "raise", current: null, opposite: null, recent: [], held: [], markets: [], trending: [], results: [raise], hidden: false } as const;
  assert.deepEqual(pickerView(list).groups, []);
  assert.equal(pickerView({ ...list, held: [{ ...raise, atoms: 1n }] }).groups[0]?.rows.length, 1);
});

test("an unread balance or an unpriced amount shows nothing, never a dash", () => {
  assert.equal(payBalance(coin("STONE", 2_500_000n), true, false), "2.5");
  assert.equal(payBalance(coin("STONE"), false, false), null, "not read yet: the dialog shows a skeleton or nothing");
  assert.equal(payBalance(coin("STONE"), false, true), "••••");
  assert.equal(usdFigure("≈ $32.00", true), "$32.00");
  assert.equal(usdFigure(null, true), null);
  assert.equal(usdFigure("—", true), null, "a panel's dash for no price becomes nothing");
  assert.equal(usdFigure(null, false), "$0.00");
});

test("the picker checks a held coin our list or the server verified, not a copy of its ticker", (t) => {
  t.after(() => installCoinCatalog(withSitePictures(LISTED_COIN_ROWS)));
  installCoinCatalog(withSitePictures(LISTED_COIN_ROWS.map((row) => (row.symbol === "LEAF" ? { ...row, verified_team: true } : row))));
  const holding = (symbol: string, coin_type: string, value_usd: string) => ({ coin_type, symbol, name: symbol, decimals: 6, balance: "5000000", value_usd });
  const held = portfolioCoinViews({ balances: null, coins: [
    holding("LEAF", listedType("LEAF"), "30.00"),
    holding("LEAF", `0x${"5a".repeat(32)}::leaf::LEAF`, "20.00"),
    { ...holding("JOEY", `0x${"70".repeat(32)}::joey::JOEY`, "10.00"), verified_team: true },
  ] } as unknown as SocialPortfolio);
  const view = pickerView({ side: "pay", query: "", current: null, opposite: null, recent: [], held, markets: [], trending: [], results: null, hidden: false });
  const yours = view.groups.find(({ id }) => id === "yours")!.rows;
  assert.deepEqual(yours.map((row) => [row.coin.symbol, row.coin.verified, row.label.endsWith(", Verified")]), [
    ["LEAF", true, true], ["LEAF", false, false], ["JOEY", true, true],
  ]);
});

test("the board's 10 SUI is for a wallet that can pay it and keep its gas", () => {
  assert.deepEqual([0n, 6_280_000_000n, 10_000_000_000n, 140_100_000_000n].map(affordsOpening), [false, false, false, true]);
});
