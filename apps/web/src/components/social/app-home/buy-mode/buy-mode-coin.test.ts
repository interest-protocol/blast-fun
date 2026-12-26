import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";

import type { RowBuy } from "../phone-home-model.ts";
import { showTrade } from "#web/components/blast-feel/trade-show.ts";
import { coveredNow, pressedCoin } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { buyModeCoin } from "./buy-mode-coin.ts";

type Input = Parameters<typeof buyModeCoin>[0];

const QUICK = { amount: "0.25", pay: "sui", slippageBps: 100 } as const;
const RICH = { sui: "5000000000", usdc: "0" };
const HELD: Input["sell"] = { held: true, out: "SUI", slippagePct: 1, onSell: () => {} };

function row(over: Partial<Record<string, unknown>> = {}): AppHomeCoin {
  return {
    presale_id: null, launch_id: "0xlaunch", coin_type: "0xa::c::C", symbol: "CAT", name: "Cat", decimals: 9, icon_url: null,
    lifecycle: "live", tradable: true, curve: { lifecycle: "live" }, sale: null,
    quote: { symbol: "SUI", type: "0x2::sui::SUI" }, price_usd: "0.00002", activity: { events: 7 }, ...over,
  } as unknown as AppHomeCoin;
}

const coin = (over: Partial<Input> = {}) => buyModeCoin({
  key: "cat", coinType: "0xa::c::C", symbol: "CAT", href: "/coin/cat", wallet: "0xme", row: row(), quick: QUICK, nowMs: 1_800_000_000_000, trading: true, balances: RICH, buying: false, sell: HELD, tap: () => {}, ...over,
});

test("each step sends exactly the amount the coin shows, on the row's own buy and Sell", () => {
  const bought: RowBuy[] = [];
  const sold: number[] = [];
  const { buy, sell } = coin({ tap: (picked) => bought.push(picked), sell: { held: true, onSell: (pct) => sold.push(pct) } });
  assert.deepEqual(buy.steps, ["Buy 0.25 SUI", "Buy 0.5 SUI", "Buy 0.75 SUI", "Buy 1 SUI"]);
  assert.deepEqual(sell.steps, ["Sell 25%", "Sell 50%", "Sell 75%", "Sell 100%"]);
  for (const step of [0, 1, 2, 3]) {
    buy.send(step);
    sell.send(step);
  }
  assert.deepEqual(bought.map(({ action }) => action.amount), ["0.25", "0.5", "0.75", "1"]);
  assert.deepEqual(sold, [25, 50, 75, 100]);
  assert.equal(buy.blocked ?? sell.blocked, undefined);
});

test("the wallet decides how far a buy climbs, and a short one never turns to another coin", () => {
  assert.equal(coin().buy.covered, 4);
  assert.equal(coin({ balances: { sui: "600000000", usdc: "9000000" } }).buy.covered, 2);
  assert.equal(coin({ balances: null }).buy.blocked, "Reading your balance");
  assert.equal(coin({ balances: { sui: "1", usdc: "9000000" } }).buy.blocked, "Not enough SUI");
  assert.equal(coin({ quick: { ...QUICK, amount: "" } }).buy.blocked, "Type an amount first");
});

test("a coin the list can only show trades nothing, and is gray like every other coin the wallet does not hold", () => {
  for (const [sell, held] of [[{ held: false, readAt: 5, onSell: () => {} }, false], [{ held: true, readAt: 5, onSell: () => {} }, true], [{ held: false, onSell: () => {} }, null]] as const) {
    const shown = coin({ row: null, sell });
    assert.equal(shown.held, held);
    for (const side of [shown.buy, shown.sell]) assert.deepEqual([side.steps, side.blocked], [[], "Can’t trade this coin here"]);
  }
});

test("a press holds only for the wallet, the coins and the slippage it was made with", () => {
  const goesBy = (over?: Partial<Input>) => { const { terms, setting } = coin(over); return `${terms} ${setting.buy} ${setting.sell}`; };
  assert.equal(goesBy({ tap: () => {} }), goesBy());
  for (const over of [
    { wallet: "0xother" }, { quick: { ...QUICK, amount: "9" } }, { quick: { ...QUICK, pay: "usdc" } }, { quick: { ...QUICK, slippageBps: 500 } },
    { sell: { ...HELD, out: "USDC" } }, { sell: { ...HELD, slippagePct: 5 } },
  ] satisfies readonly Partial<Input>[]) assert.notEqual(goesBy(over), goesBy(), JSON.stringify(over));
  assert.equal(coin().sell.into, "SUI");
  assert.equal(coin({ quick: { ...QUICK, amount: "9" } }).setting.sell, coin().setting.sell, "a sale does not go by the amount of a buy");
});

test("a coin with a trade on its way, one not held and one that cannot trade here say so", () => {
  const blocked = (over: Partial<Input>) => { const { buy, sell } = coin(over); return [buy.blocked, sell.blocked]; };
  assert.deepEqual(blocked({ sell: { ...HELD, busy: true } }), ["Trade on its way", "Trade on its way"]);
  assert.deepEqual(blocked({ buying: true }), [undefined, "Trade on its way"], "a buy takes another buy beside it, never a sale");
  assert.equal(coin({ buying: true }).buying, true);
  // Sent and not settled: another press must not become a second sale.
  assert.equal(coin({ sell: { ...HELD, pending: true } }).sell.blocked, "Trade on its way");
  assert.equal(coin({ sell: { held: false, onSell: () => {} } }).sell.blocked, "You hold no CAT");
  assert.equal(coin({ sell: { ...HELD, disabled: true, disabledReason: "Choose a different payout currency" } }).sell.blocked, "Choose a different payout currency");
  const shown = coin({ row: null });
  assert.equal(shown.buy.blocked, shown.sell.blocked);
  assert.ok(shown.buy.blocked);
  assert.equal(shown.coinType, coin().coinType, "it still shows a trade that is on its way");
});

test("a coin counts as not held only once a finished read of the wallet says so", () => {
  const held = (sell: Input["sell"]) => coin({ sell }).held;
  assert.equal(held({ ...HELD, readAt: 1 }), true);
  assert.equal(held({ held: false, readAt: 1, onSell: () => {} }), false);
  // The wallet is still being read, or the read failed.
  assert.equal(held({ held: false, onSell: () => {} }), null);
  assert.equal(held({ held: false, readAt: undefined, onSell: () => {} }), null);
  assert.equal(held(undefined), null);
  assert.equal(coin({ sell: { held: false, readAt: 1, onSell: () => {} } }).buy.blocked, undefined, "a gray coin can be bought");
});

test("a presale joins through its own sheet, with nothing to climb or sell", () => {
  const sale = { start_ms: 1_799_999_999_999, end_ms: 1_800_000_060_000 };
  const { buy, sell } = coin({ row: row({ presale_id: "0xsale", launch_id: null, curve: null, lifecycle: "open", sale }) });
  assert.deepEqual(buy.steps, ["Join presale"]);
  assert.equal(sell.blocked, "Nothing to sell yet");
  const unheld = coin({ row: row({ presale_id: "0xsale", launch_id: null, curve: null, lifecycle: "open", sale }), sell: { held: false, readAt: 1, onSell: () => {} } });
  assert.deepEqual([unheld.held, unheld.sell.blocked, unheld.buy.blocked], [false, "Nothing to sell yet", undefined], "gray like every coin not held");
});

test("buys on their way count in what the wallet still covers, for every coin paid with the same money", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pay = (over: object = {}) => showTrade({ side: "buy", coin: "dog", symbol: "DOG", wallet: "0xme", amount: "0.25 SUI", pays: { coin: "SUI", atoms: 250_000_000n }, ...over });
  const now = (over?: Partial<Input>) => { const read = coin({ balances: { sui: "600000000", usdc: "9000000" }, ...over }); const { covered, blocked } = pressedCoin(read, undefined, false, coveredNow(read)).buy; return [covered, blocked]; };
  assert.deepEqual(now(), [2, undefined]);
  const others = [pay({ wallet: "0xother" }), pay({ pays: { coin: "USDC", atoms: 9_000_000n } }), pay({ pays: undefined })];
  assert.deepEqual(now(), [2, undefined], "another wallet, another coin, a buy paid some other way");
  const [first, second] = [pay(), pay()];
  assert.deepEqual(now(), [0, "Not enough SUI"]);
  assert.deepEqual(now({ balances: null }), [4, "Reading your balance"], "what stood in the way before is said first");
  first("failed", "Price moved");
  assert.deepEqual(now(), [1, undefined], "what was not spent is there again");
  for (const end of [second, ...others]) end("confirmed");
  t.mock.timers.runAll();
});
