import assert from "node:assert/strict";
import test from "node:test";

import type { WalletCoinView } from "../../coins/coin-model.ts";
import { tradableCoinView } from "../../coins/swap-model.ts";
import {
  actionView, boardLine, choosePair, openingPair, payBalance, pickerView, quickPicks, SUI_COIN, swapKind, swapTitle, usdFigure, USDC_COIN, withRecent,
  type ControlsState, type SwapMarket,
} from "./swap-dialog-model.ts";

const tradeCoin = (symbol: string) => ({ coin_type: `0x${symbol.length.toString(16)}a::${symbol.toLowerCase()}::${symbol}`, symbol, name: symbol, decimals: 6, icon_url: null, usd_price: null, presale_id: null });
const coin = (symbol: string, atoms = 0n, value: number | null = null): WalletCoinView => ({ ...tradableCoinView(tradeCoin(symbol)), atoms, amount: Number(atoms) / 1e6, value });
const STONE = coin("STONE");
const market = (symbol: string, change: string): SwapMarket => ({ coin: tradeCoin(symbol), marketCap: "$40.6K", price: "$0.01", change: { text: change, dir: change.startsWith("+") ? "up" : "down" } });

const idle: ControlsState = { cta: { label: "Buy STONE", enabled: true, busy: false, action: "trade" }, successful: false, waiting: false, review: null, warning: null, quoteError: null, cost: "Pay 10 SUI for at least 655,290 STONE. Blast fee 0.3%." };

test("kind and title follow the coins: buy a coin, sell a coin, else swap", () => {
  assert.equal(swapKind({ pay: SUI_COIN, get: STONE }), "buy");
  assert.equal(swapKind({ pay: STONE, get: SUI_COIN }), "sell");
  assert.equal(swapKind({ pay: SUI_COIN, get: USDC_COIN }), "swap");
  assert.equal(swapTitle({ pay: SUI_COIN, get: STONE }, null), "Buy STONE");
  assert.equal(swapTitle({ pay: STONE, get: SUI_COIN }, null), "Sell STONE");
  assert.equal(swapTitle({ pay: SUI_COIN, get: null }, null), "Swap");
  assert.equal(swapTitle({ pay: SUI_COIN, get: STONE }, "pay"), "Pay with");
  assert.equal(swapTitle({ pay: SUI_COIN, get: STONE }, "get"), "Get");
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

test("picker: Recent, Yours over $1 by value, Trending you do not hold by move; chips SUI, USDC and two trending", () => {
  const held = [coin("AUG", 1n, 4298), coin("DUST", 1n, 0.5), coin("STONE", 1n, 2677)];
  const markets = [market("MOON", "+15.2%"), market("STONE", "+2.9%"), market("PRISM", "+16.1%"), market("ZEST", "−13.7%")];
  const view = pickerView({ side: "pay", query: "", current: SUI_COIN.coinType, recent: [STONE], held, markets, results: null, hidden: false });
  assert.deepEqual(view.groups.map((g) => [g.id, g.rows.map((r) => r.coin.symbol)]), [
    ["recent", ["STONE"]], ["yours", ["AUG", "STONE"]], ["trending", ["PRISM", "MOON", "ZEST"]],
  ]);
  assert.deepEqual(view.chips.map((c) => [c.coin.symbol, c.current]), [["SUI", true], ["USDC", false], ["PRISM", false], ["MOON", false]]);
  const aug = view.groups[1]!.rows[0]!;
  assert.equal(aug.label, "AUG, AUG, you hold $4,298");
  assert.equal(view.groups[2]!.rows[0]!.label, "PRISM, PRISM, market cap $40.6K");
});

test("picker search: results, else the no-match state once the route answered", () => {
  const found = pickerView({ side: "get", query: "sto", current: null, recent: [], held: [], markets: [], results: [STONE], hidden: false });
  assert.deepEqual(found.groups.map((g) => [g.title, g.rows.map((r) => r.coin.symbol)]), [["Results", ["STONE"]]]);
  assert.equal(pickerView({ side: "get", query: "zzz", current: null, recent: [], held: [], markets: [], results: null, hidden: false }).empty, false, "still asking");
  assert.equal(pickerView({ side: "get", query: "zzz", current: null, recent: [], held: [], markets: [], results: [], hidden: false }).empty, true);
});

test("quick picks leave out the pay coin", () => {
  assert.deepEqual(quickPicks(SUI_COIN, [market("PRISM", "+16%")], []).map((c) => c.symbol), ["USDC", "PRISM"]);
});

test("the V1 money sentence in the board's order", () => {
  assert.equal(boardLine("Pay 10 SUI for at least 655,290.5 STONE. Blast fee 0.3%.", "buy"), "Buy at least 655,290.5 STONE for 10 SUI. Blast fee 0.3%.");
  assert.equal(boardLine("Sell 5 STONE for at least 1.2 SUI.", "sell"), "Sell 5 STONE for at least 1.2 SUI.");
  assert.equal(boardLine("The network fee needs 0.01 SUI. You have 0 SUI.", "buy"), "The network fee needs 0.01 SUI. You have 0 SUI.");
});

test("the button: select, enter, not enough, the count, busy, done", () => {
  const buy = { pay: SUI_COIN, get: STONE };
  assert.deepEqual(actionView({ pay: SUI_COIN, get: null }, idle, null).action, { label: "Select a coin", off: true, status: "idle", counting: false });
  const ready = actionView(buy, idle, null);
  assert.equal(ready.action.label, "Buy STONE");
  assert.equal(ready.line?.text, "Buy at least 655,290 STONE for 10 SUI. Blast fee 0.3%.");
  const empty = actionView(buy, { ...idle, cta: { ...idle.cta, enabled: false, reason: "Enter an amount." }, cost: "Enter an amount." }, null);
  assert.deepEqual([empty.action.label, empty.action.off, empty.line], ["Enter an amount", true, null]);
  const short = actionView(buy, { ...idle, cta: { ...idle.cta, enabled: false, reason: "Not enough SUI for this amount." }, cost: "Not enough SUI for this amount." }, null);
  assert.deepEqual([short.action.label, short.line], ["Not enough SUI", { text: "Not enough SUI for this amount.", strong: true }]);
  const count = actionView(buy, idle, 3);
  assert.deepEqual([count.action.label, count.action.counting, count.announce], ["Buying in 3", true, "Buying in 3 seconds. Undo to cancel."]);
  assert.equal(actionView(buy, { ...idle, cta: { ...idle.cta, busy: true } }, null).action.status, "busy");
  assert.deepEqual(actionView(buy, { ...idle, successful: true }, null).action, { label: "Bought", off: false, status: "done", counting: false });
  assert.equal(actionView({ pay: SUI_COIN, get: USDC_COIN }, idle, null).action.label, "Swap");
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
