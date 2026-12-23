import assert from "node:assert/strict";
import test from "node:test";

import type { WalletCoinView } from "../../coins/coin-model.ts";
import { tradableCoinView } from "../../coins/swap-model.ts";
import {
  actionView, boardLine, canPress, choosePair, openingPair, parseSwapSlippage, payBalance, pickedCoin, pickerView, quickPicks, SUI_COIN, swapKind, swapTitle, usdFigure, USDC_COIN, withRecent,
  type ControlsState, type SwapMarket,
} from "./swap-dialog-model.ts";

const tradeCoin = (symbol: string) => ({ coin_type: `0x${symbol.length.toString(16)}a::${symbol.toLowerCase()}::${symbol}`, symbol, name: symbol, decimals: 6, icon_url: null, usd_price: null, presale_id: null });
const coin = (symbol: string, atoms = 0n, value: number | null = null): WalletCoinView => ({ ...tradableCoinView(tradeCoin(symbol)), atoms, amount: Number(atoms) / 1e6, value });
const STONE = coin("STONE");
const market = (symbol: string, change: string, column: SwapMarket["column"] = "new"): SwapMarket => ({ coin: tradeCoin(symbol), column, marketCap: "$40.6K", price: "$0.01", change: { text: change, dir: change.startsWith("+") ? "up" : "down" } });

const idle: ControlsState = { cta: { label: "Buy STONE", enabled: true, busy: false, action: "trade" }, successful: false,
  pending: false, waiting: false, review: null, warning: null, quoteError: null, cost: "Pay 10 SUI for at least 655,290 STONE. Blast fee 0.3%." };

test("kind and title follow the coins: buy a coin, sell a coin, else swap", () => {
  assert.equal(swapKind({ pay: SUI_COIN, get: STONE }), "buy");
  assert.equal(swapKind({ pay: STONE, get: SUI_COIN }), "sell");
  assert.equal(swapKind({ pay: SUI_COIN, get: USDC_COIN }), "swap");
  assert.equal(swapTitle({ pay: SUI_COIN, get: STONE }, null), "Buy STONE");
  assert.equal(swapTitle({ pay: STONE, get: SUI_COIN }, null), "Sell STONE");
  assert.equal(swapTitle({ pay: SUI_COIN, get: null }, null), "Swap");
  assert.equal(swapTitle({ pay: SUI_COIN, get: STONE }, "pay"), "Pay with");
  assert.equal(swapTitle({ pay: SUI_COIN, get: STONE }, "get"), "Select coin");
});

test("openers: Swap pays SUI with nothing to get, Buy gets the coin, Sell pays it for SUI", () => {
  assert.deepEqual(openingPair({}, []), { pay: SUI_COIN, get: null });
  assert.equal(openingPair({ to: tradeCoin("STONE") }, []).get?.symbol, "STONE");
  const sell = openingPair({ from: tradeCoin("STONE") }, [coin("STONE", 5_000_000n, 3)]);
  assert.equal(sell.pay.atoms, 5_000_000n, "a held coin keeps its balance");
  assert.equal(sell.get?.coinType, SUI_COIN.coinType);
});

test("the same-coin rule: picking the other side's coin swaps the two", () => {
  const pair = { pay: SUI_COIN, get: STONE };
  assert.deepEqual(choosePair(pair, "pay", STONE), { pair: { pay: STONE, get: SUI_COIN }, clear: true });
  assert.deepEqual(choosePair(pair, "get", SUI_COIN), { pair: { pay: STONE, get: SUI_COIN }, clear: true });
  assert.deepEqual(choosePair({ pay: SUI_COIN, get: null }, "get", SUI_COIN), { pair: { pay: USDC_COIN, get: SUI_COIN }, clear: true });
  assert.deepEqual(choosePair({ pay: USDC_COIN, get: null }, "get", USDC_COIN), { pair: { pay: SUI_COIN, get: USDC_COIN }, clear: true });
  assert.deepEqual(choosePair(pair, "get", USDC_COIN), { pair: { pay: SUI_COIN, get: USDC_COIN }, clear: false });
  assert.deepEqual(choosePair(pair, "pay", USDC_COIN), { pair: { pay: USDC_COIN, get: STONE }, clear: true });
});

test("recent keeps four, newest first, without repeats", () => {
  const list = ["A", "B", "C", "D", "E"].map((s) => coin(s)).reduce(withRecent, [] as readonly WalletCoinView[]);
  assert.deepEqual(list.map((c) => c.symbol), ["E", "D", "C", "B"]);
  assert.deepEqual(withRecent(list, list[2]!).map((c) => c.symbol), ["C", "E", "D", "B"]);
});

test("picker groups eligible markets by category and keeps base shortcuts separate", () => {
  const held = [coin("AUG", 1n, 4298), coin("DUST", 1n, 0.5), coin("STONE", 1n, 2677)];
  const markets = [
    market("MOON", "+15.2%"), market("STONE", "+2.9%"), market("PRISM", "+16.1%", "graduated"), market("ZEST", "−13.7%", "graduating"),
    { ...market("USDC", "+40%"), coin: { ...tradeCoin("USDC"), coin_type: USDC_COIN.coinType } },
  ];
  const view = pickerView({ side: "pay", query: "", current: SUI_COIN.coinType, opposite: null, recent: [STONE], held, markets, trending: [markets[1]!, markets[0]!, markets[4]!, markets[2]!], results: null, hidden: false });
  assert.deepEqual(view.groups.filter((g) => g.id !== "ecosystem").map((g) => [g.title, g.rows.map((r) => r.coin.symbol)]), [
    ["Trending", ["MOON", "PRISM"]], ["New", ["MOON", "STONE"]], ["Graduating", ["ZEST"]], ["Graduated", ["PRISM"]],
    ["Recent", ["STONE"]], ["Yours", ["AUG", "STONE"]], ["Memes", ["MOON", "STONE", "PRISM", "ZEST"]],
  ]);
  assert.ok(view.groups.find(({ id }) => id === "ecosystem")?.rows.some(({ coin }) => coin.symbol === "WAL"));
  assert.deepEqual(view.chips.map((c) => [c.coin.symbol, c.current]), [["SUI", true], ["USDC", false]]);
  assert.equal(view.groups.find(({ id }) => id === "yours")?.rows[0]?.label, "AUG, AUG, you hold $4,298");
  assert.equal(view.groups[0]!.rows[0]!.label, "MOON, MOON, market cap $40.6K, +15.2%");
});

test("the picker checks the original community coin, not a copy of its ticker", () => {
  const type = "0x8993129d72e733985f7f1a00396cbd055bad6f817fee36576ce483c8bbb8b87b::sudeng::SUDENG";
  const recorded = market("HIPPO", "+3%");
  const real = { ...recorded, change: { ...recorded.change!, period: "3h" }, coin: { ...tradeCoin("HIPPO"), coin_type: type } };
  const copy = { ...market("HIPPO", "+9%"), coin: { ...tradeCoin("HIPPO"), coin_type: type.replace(/^0x[^:]+/, "0x1") } };
  const view = pickerView({ side: "get", query: "", current: null, opposite: null, recent: [], held: [], markets: [real, copy], trending: [real, copy], results: null, hidden: false });
  const label = "HIPPO, HIPPO, market cap $40.6K";
  const said = [[true, `${label}, +3% 3h, Verified community`], [false, `${label}, +9%`]];
  assert.deepEqual(view.groups[0]!.rows.map((row) => [!!row.coin.verifiedCommunity, row.label]), said);
  assert.deepEqual(view.hot?.map((card) => [!!card.verified, card.label]), said);
  assert.deepEqual(view.groups[0]!.rows.map((row) => row.sub), ["+3% 3h", "+9%"], "a move that covers less than a day says so");
});

test("picker search: results, else the no-match state once the route answered", () => {
  const found = pickerView({ side: "get", query: "sto", current: null, opposite: null, recent: [], held: [], markets: [], trending: [], results: [STONE], hidden: false });
  assert.deepEqual(found.groups.map((g) => [g.title, g.rows.map((r) => r.coin.symbol)]), [["Results", ["STONE"]]]);
  assert.equal(pickerView({ side: "get", query: "zzz", current: null, opposite: null, recent: [], held: [], markets: [], trending: [], results: null, hidden: false }).empty, false, "still asking");
  assert.equal(pickerView({ side: "get", query: "zzz", current: null, opposite: null, recent: [], held: [], markets: [], trending: [], results: [], hidden: false }).empty, true);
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
  const pair = { pay: SUI_COIN, get: STONE };
  const input = { held: [], recent: [], markets: [], results: [] };
  const usdc = pickedCoin(USDC_COIN.coinType, pair, input);
  assert.equal(usdc, USDC_COIN);
  assert.deepEqual(choosePair(pair, "pay", usdc!), { pair: { pay: USDC_COIN, get: STONE }, clear: true });
  assert.equal(pickedCoin(SUI_COIN.coinType, { pay: USDC_COIN, get: STONE }, input), SUI_COIN);
});

test("a launch in the ranking remains discoverable while the route is unresolved", () => {
  const moon = market("MOON", "+1%");
  const curve = { ...moon, coin: { ...moon.coin, launch_id: "curve" } };
  const input = { side: "get" as const, query: "moon", current: null, recent: [], held: [], markets: [curve], trending: [], results: [tradableCoinView(curve.coin)], hidden: false };
  assert.equal(pickerView({ ...input, opposite: STONE.coinType }).groups[0]?.rows[0]?.coin.symbol, "MOON");
  assert.equal(pickerView({ ...input, opposite: SUI_COIN.coinType }).groups[0]?.rows[0]?.coin.symbol, "MOON");
});

test("only a confirmed curve restricts the base shortcuts", () => {
  const marketRow = market("STONE", "+1%");
  const marketStone = { ...marketRow, coin: { ...marketRow.coin, launch_id: "curve" } };
  const input = {
    side: "pay" as const, query: "", current: USDC_COIN.coinType, opposite: STONE.coinType,
    recent: [], held: [], markets: [], trending: [], results: [], hidden: false,
  };
  assert.deepEqual(pickerView({ ...input, markets: [marketStone] }).chips.map(({ coin }) => coin.symbol), ["SUI", "USDC"]);
  assert.deepEqual(pickerView({ ...input, oppositeQuote: USDC_COIN.coinType }).chips.map(({ coin }) => coin.symbol), ["USDC"]);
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
  const picks = quickPicks(SUI_COIN, ranked, [], (coinType) => coinType !== unsupported.coin.coin_type);
  assert.deepEqual(picks.map((coin) => coin.symbol), ["USDC", "PRISM", "DRIFT", "MOON"]);
});

test("the V1 money sentence in the board's order", () => {
  assert.equal(boardLine("Pay 10 SUI for at least 655,290.5 STONE. Blast fee 0.3%.", "buy"), "Buy at least 655,290.5 STONE for 10 SUI. Blast fee 0.3%.");
  assert.equal(boardLine("Sell 5 STONE for at least 1.2 SUI.", "sell"), "Sell 5 STONE for at least 1.2 SUI.");
  assert.equal(boardLine("The network fee needs 0.01 SUI. You have 0 SUI.", "buy"), "The network fee needs 0.01 SUI. You have 0 SUI.");
});

test("the button: select, enter, not enough, busy, done", () => {
  const buy = { pay: SUI_COIN, get: STONE };
  assert.deepEqual(actionView({ pay: SUI_COIN, get: null }, idle).action, { verb: "Swap", block: { reason: "Select a coin", field: "get" } });
  const ready = actionView(buy, idle);
  assert.deepEqual(ready.action, { verb: "Buy STONE" });
  assert.equal(canPress(ready.action), true);
  assert.equal(ready.line?.text, "Buy at least 655,290 STONE for 10 SUI. Blast fee 0.3%.");
  const repriced = actionView(buy, { ...idle, review: "Price changed. Review the new minimum." });
  assert.deepEqual(repriced.action, { verb: "Buy STONE" });
  assert.match(repriced.line?.text ?? "", /Buy at least 655,290.*Press again to trade/);
  const empty = actionView(buy, { ...idle, cta: { ...idle.cta, enabled: false, reason: "Enter an amount." }, cost: "Enter an amount." });
  assert.deepEqual(empty, { action: { verb: "Buy STONE", block: { reason: "Enter an amount", field: "pay" } }, line: null });
  assert.equal(canPress(empty.action), false);
  const short = actionView(buy, { ...idle, cta: { ...idle.cta, enabled: false, reason: "Not enough SUI for this amount." }, cost: "Not enough SUI for this amount." });
  assert.deepEqual(short, { action: { verb: "Buy STONE", block: { reason: "Not enough SUI", tone: "wrong", field: "pay" } }, line: null }, "said once, on the button");
  const off = (reason?: string, quoteError: string | null = null) => actionView(buy, { ...idle, quoteError, cta: { ...idle.cta, enabled: false, reason } }).action;
  assert.equal(off("Your wallet could not load.").block?.reason, "Your wallet could not load");
  assert.equal(off("No market for this trade yet. Choose a different token.").block?.reason, "No market yet. Pick another coin");
  assert.equal(off("No market for this trade yet. Choose a different token.").block?.field, "get");
  assert.deepEqual(off(), { verb: "Buy STONE", waiting: true }, "a quote on its way gives no reason");
  const unread = { ...idle, cta: { ...idle.cta, action: null, enabled: false, reason: "Your wallet could not load." } };
  assert.deepEqual(actionView(buy, { ...unread, inBalancePending: true }).action, { verb: "Buy STONE", waiting: true }, "a balance on its way is not a failure");
  const retryBalance = () => undefined;
  assert.deepEqual(actionView(buy, { ...unread, retryBalance }).action.block, { reason: "Balance didn’t load. Try again", fix: retryBalance });
  assert.equal(off(undefined, "Couldn’t get a price. Try again.").block?.reason, "Can’t trade right now", "the line has the details");
  for (const action of [off("x"), off()]) assert.equal(canPress(action), false);
  const busy = actionView(buy, { ...idle, cta: { ...idle.cta, busy: true } }).action;
  assert.deepEqual(busy, { verb: "Buy STONE", working: "Buying…" });
  const bought = actionView(buy, { ...idle, successful: true }).action;
  assert.deepEqual(bought, { verb: "Buy STONE", done: "Bought" });
  assert.deepEqual([canPress(busy), canPress(bought)], [false, false], "one press, one trade");
  assert.equal(actionView({ pay: SUI_COIN, get: USDC_COIN }, idle).action.verb, "Swap");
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
