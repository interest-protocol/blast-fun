import assert from "node:assert/strict";
import test from "node:test";

import type { DcaOrder, LimitOrder } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import type { Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import {
  alertsOf, amountText, awayText, chosenItem, dcaResult, dcaWaits, endOf, keptRanks, leftText, limitAway, matchesCoin, onFilter, orderWords, placeOf, steppedItem, sumOf,
  type BoardItem, type BoardItems, type OrderUnits,
} from "./board-model.ts";

const HOUR = 3_600_000;
const item = (id: string, kind: BoardItem["kind"], coinType: string): BoardItem => ({ id, kind, coinType, order: null });
const ITEMS: BoardItems = [item("d1", "dca", "A"), item("s", "cash", "S"), item("d2", "dca", "B"), item("p", "presale", ""), item("l1", "limit", "A"), item("c1", "coin", "C")];

/** One coin costs 0.5 of the quote and the coin's cap is $1M. */
const UNITS: OrderUnits = { asset: { symbol: "MOON", decimals: 6 }, quote: { symbol: "USDC", decimals: 6 }, price: 0.5, cap: 1_000_000 };
const limit = (buy: boolean, target: number): Order => {
  const quote = 200_000_000n, asset = BigInt(Math.round(200 / target)) * 1_000_000n;
  const [sold, bought] = buy ? [quote, asset] : [asset, quote];
  return { id: "l", buy, allocation: sold, remaining: sold, paid: 0n, received: 0n, fills: [], limit: { allocatedCoin: { coin: "", amount: sold }, buyCoin: { coin: "", amount: bought } } as unknown as LimitOrder } as unknown as Order;
};
const dca = (minPrice: bigint): Order => ({
  id: "d", buy: true, allocation: 400_000_000n, remaining: 400_000_000n, paid: 0n, received: 0n, fills: [],
  dca: { overview: { totalTrades: 10, tradesRemaining: 6, intervalMs: 24 * HOUR, strategy: { minPrice, maxPrice: 0n } } } as unknown as DcaOrder,
}) as unknown as Order;

test("the arrows walk the rows that are shown and come round, past the one that opens nothing", () => {
  const [d1, , d2, , l1, c1] = ITEMS as readonly [BoardItem, BoardItem, BoardItem, BoardItem, BoardItem, BoardItem];
  assert.equal(steppedItem(ITEMS, d2, 1)?.id, "l1", "presales are no coin");
  assert.equal(steppedItem(ITEMS, c1, 1)?.id, "d1");
  assert.equal(steppedItem(ITEMS, d1, -1)?.id, "c1");
  assert.equal(steppedItem(ITEMS, null, 1)?.id, "d1");
  assert.equal(steppedItem([], null, 1), null);
  const dcas = onFilter(ITEMS, "dcas");
  assert.equal(steppedItem(dcas, d2, 1)?.id, "d1", "a filter keeps the walk to its rows");
  assert.equal(steppedItem(dcas, l1, 1)?.id, "d1", "from a row it hides, the walk starts at the first");
  assert.deepEqual(onFilter(ITEMS, "coins").map(({ id }) => id), ["s", "p", "c1"]);
  assert.equal(placeOf(ITEMS, l1), "4 of 5");
  assert.equal(placeOf(dcas, l1), null);
});

test("the page is on what was pressed, and on the coin's first item once that is gone", () => {
  assert.equal(chosenItem(ITEMS, "l1", "A")?.id, "l1");
  assert.equal(chosenItem(ITEMS, "ended", "A")?.id, "d1");
  assert.equal(chosenItem(ITEMS, "l1", "C")?.id, "c1", "a pick about another coin does not hold the page");
  assert.equal(chosenItem(ITEMS, null, "Z"), null);
});

test("a figure without a price is missing from a sum, never zero in it", () => {
  assert.deepEqual(sumOf([1, 2.5]), { usd: 3.5, more: false });
  assert.deepEqual(sumOf([1, null]), { usd: 1, more: true });
  assert.deepEqual(sumOf([null, null]), { usd: null, more: true }, "nothing with a price is no $0");
});

test("a moving price never moves a row; a new item and a first price do", () => {
  const first = keptRanks(null, [{ id: "a", rank: 2 }, { id: "b", rank: 1 }, { id: "c", rank: null }]);
  assert.deepEqual(first.ids, ["b", "a", "c"]);
  assert.equal(keptRanks(first, [{ id: "a", rank: 0 }, { id: "b", rank: 1 }, { id: "c", rank: null }]), first);
  assert.deepEqual(keptRanks(first, [{ id: "a", rank: 0 }, { id: "b", rank: 1 }, { id: "c", rank: 0.5 }]).ids, ["a", "c", "b"]);
  assert.deepEqual(keptRanks(first, [{ id: "a", rank: 0 }, { id: "d", rank: 3 }]).ids, ["a", "d"]);
});

test("a limit says what it does and how far the price has to go", () => {
  assert.deepEqual(orderWords(limit(true, 0.4), UNITS), { verb: "Buy", rest: "200 USDC at $800K" });
  assert.equal(orderWords(limit(true, 0.4), UNITS, true).rest.includes("200"), false, "a hidden amount stays hidden");
  assert.equal(awayText(limitAway(limit(true, 0.4), UNITS)), "20.0% away");
  assert.equal(awayText(limitAway(limit(false, 1), UNITS)), "100% away");
  assert.equal(awayText(limitAway(limit(true, 0.8), UNITS)), "At its price");
  const sale = limit(false, 1);
  const stopped = { ...sale, limit: { ...sale.limit!, outputToInputStopLossExchangeRate: 0.45 } };
  assert.equal(awayText(limitAway(stopped, UNITS)), "10.0% away", "the stop loss is nearer than the limit");
  assert.equal(awayText(limitAway(limit(true, 0.4), { ...UNITS, price: null })), "No price");
});

test("a DCA waits while the price is past its own bound", () => {
  // 40 USDC a trade for at least 100 MOON is at most 0.4 each, and the price is 0.5.
  assert.equal(dcaWaits(dca(100_000_000n), UNITS), "below $800K");
  assert.equal(dcaWaits(dca(100_000_000n), { ...UNITS, price: 0.39 }), null);
  assert.equal(dcaWaits(dca(0n), UNITS), null);
  assert.deepEqual(orderWords(dca(0n), UNITS), { verb: "Buy", rest: "40 USDC every day" });
});

test("times are short, and only an end within a day is a warning", () => {
  assert.deepEqual([34 * 60_000, 5.2 * HOUR, 54 * HOUR, 30 * 24 * HOUR].map(leftText), ["34m", "5h 12m", "2d 6h", "30d"]);
  assert.deepEqual(endOf(3 * HOUR, 0), { text: "3h", soon: true });
  assert.deepEqual(endOf(900 * 24 * HOUR, 0), { text: null, soon: false });
});

test("a DCA's result is what it bought against what that cost", () => {
  // 40 USDC bought 100 MOON at 0.4 each, and each is 0.5 now.
  const traded = { ...dca(0n), paid: 40_000_000n, received: 100_000_000n };
  const result = dcaResult(traded, UNITS)!;
  assert.equal(result.move.toFixed(2), "0.25");
  assert.equal(result.made.toFixed(2), "10.00");
  assert.equal(amountText(-result.made, UNITS.quote!), "10 USDC");
  assert.equal(dcaResult(dca(0n), UNITS), null, "nothing bought yet");
  assert.equal(dcaResult(traded, { ...UNITS, old: true }), null, "an old price tells nothing about now");
});

test("search finds a ticker or a name, with or without its dollar sign", () => {
  assert.ok(matchesCoin("$moo", "MOON", null));
  assert.ok(matchesCoin(" paper", "MOON", "Paper Moon"));
  assert.ok(!matchesCoin("sun", "MOON", "Paper Moon"));
});

test("an old price never says that an order is at its price or waits", () => {
  const items = [limit(true, 0.5), dca(100_000_000n)].map((order, at): BoardItem => ({ id: String(at), kind: order.dca ? "dca" : "limit", coinType: "A", order: order.limit ? { ...order, limit: { ...order.limit, expiryTimestamp: 90 * HOUR } } : { ...order, dca: { ...order.dca!, trades: [], failed: [] } } }));
  assert.deepEqual(alertsOf(items, () => UNITS, 0).map(({ text }) => text), ["DCA waits below $800K", "buy is at its price"]);
  assert.deepEqual(alertsOf(items, () => ({ ...UNITS, old: true }), 0), []);
  assert.deepEqual([limitAway(items[0]!.order!, { ...UNITS, old: true }), dcaWaits(items[1]!.order!, { ...UNITS, old: true })], [null, null], "nor do its row and its details");
});

test("what needs the trader comes first by how pressing it is, and a calm order says nothing", () => {
  const order = (id: string, value: Order): BoardItem => ({ id, kind: value.dca ? "dca" : "limit", coinType: "A", order: value });
  const ending = (value: Order, left: number) => ({ ...value, limit: { ...value.limit!, expiryTimestamp: left } });
  const failed = dca(0n);
  const broken = { ...failed, dca: { ...failed.dca!, trades: [{ txnTimestamp: 5 }], failed: [{ timestamp: 9 }] } } as unknown as Order;
  const over = { ...failed, dca: { ...failed.dca!, trades: [{ txnTimestamp: 9 }], failed: [{ timestamp: 5 }] } } as unknown as Order;
  const quiet = (value: Order) => ({ ...value, dca: { ...value.dca!, trades: [], failed: [] } }) as unknown as Order;
  const said = alertsOf([
    order("calm", ending(limit(true, 0.4), 90 * HOUR)), order("near", ending(limit(true, 0.495), 90 * HOUR)), order("stuck", quiet(dca(100_000_000n))),
    order("ends", ending(limit(true, 0.4), 3 * HOUR)), order("broken", broken), order("over", over),
  ], () => UNITS, 0);
  assert.deepEqual(said.map(({ item, tone, text }) => [item.id, tone, text]), [
    ["broken", "warn", "last buy failed"], ["ends", "warn", "limit ends in 3h"], ["stuck", "warn", "DCA waits below $800K"], ["near", "near", "buy is 1.0% away"],
  ]);
});
