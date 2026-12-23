import test from "node:test";
import assert from "node:assert/strict";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import { Transaction } from "@mysten/sui/transactions";
import { matchesDcaRecipient, ORDER_CALLS } from "./aftermath-orders.ts";
import { chartSpan, limitDistance, describeOrder, marketPoints, orderList, orderPrices, pointsAround, capScale, pricesAsCaps, quoteRates, tradeMarks, type Point } from "./order-history.ts";
import type { DcaOrder, LimitOrder } from "./aftermath-orders.ts";

const sui = "0x2::sui::SUI";
const coin = "0x111::blast::BLAST";
const created = { timestamp: 100, txnDigest: "create" };
const allocation = { coin: sui, amount: 10_000_000_000n };
const fill = (at: number, paid: string, received: string) => ({
  allocatedCoin: { coin: sui, amount: paid }, buyCoin: { coin, amount: received }, txnDigest: String(at), txnTimestamp: at,
});
const dca: DcaOrder = {
  objectId: "dca", failed: [],
  overview: { created, allocatedCoin: allocation, buyCoin: { coin, amount: 4_000_000n },
    totalSpent: 5_000_000_000n, intervalMs: 100, totalTrades: 4, tradesRemaining: 2 },
  trades: [fill(300, "3000000000", "3000000"), fill(200, "2000000000", "1000000")],
};
const limit: LimitOrder = {
  objectId: "limit", allocatedCoin: { coin, amount: 4_000_000n }, buyCoin: allocation,
  currentAmountSold: 1_000_000n, currentAmountBought: 3_000_000_000n, expiryTimestamp: 800, status: "Expired",
  created: { ...created, timestamp: 150 }, finished: { timestamp: 800, txnDigest: "end" },
};

test("a DCA uses actual, time-ordered fills and a weighted price with unequal decimals", () => {
  const order = describeOrder(dca, false);
  assert.equal(order.buy, true);
  assert.equal(order.status, "Ended");
  const prices = orderPrices(order, 6, 9);
  assert.deepEqual(prices.fills.map(item => [item.at, item.value]), [[200, 2], [300, 1]]);
  assert.equal(prices.average, 1.25);
  assert.equal(describeOrder(dca, true).status, "Active");
  assert.equal(describeOrder({ ...dca, overview: { ...dca.overview, tradesRemaining: 0 } }, false).status, "Completed");
});

test("partly sold limit keeps its target and outcome separate without inventing fills", () => {
  const order = describeOrder(limit, false);
  assert.equal(order.buy, false);
  assert.equal(order.status, "Expired");
  assert.deepEqual(orderPrices(order, 6, 9), { average: 3, target: 2.5, fills: [] });
  const unfilled = describeOrder({ ...limit, currentAmountSold: 0n, currentAmountBought: 0n }, false);
  assert.equal(orderPrices(unfilled, 6, 9).average, null);
});

test("coin shortcut matches either leg with normalized types, newest first", () => {
  assert.deepEqual(orderList([dca], [limit], false, CREATE_SUI_QUOTE_TYPE).map(order => [order.id, order.buy]), [["limit", false], ["dca", true]]);
  assert.deepEqual(orderList([dca], [limit], false, "0x555::other::OTHER"), []);
});

test("market context only compares like units in matching price buckets", () => {
  const history = (points: [number, string][]) => ({ tier: "5m", points } as unknown as SocialPriceHistory);
  const asset = history([[1000, "4"], [301000, "5"], [601000, "3"]]);
  assert.deepEqual(marketPoints(asset, history([[1010, "2"], [302000, "0"]]), sui), [{ at: 1000, value: 2, rate: 2 }]);
  assert.deepEqual(marketPoints(asset, undefined, sui), []);
});

test("a sale for USDC never turns into a buy from the USDC shortcut", () => {
  const usdc = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
  const sell = { ...limit, allocatedCoin: allocation, buyCoin: { coin: usdc, amount: 6000000n }, recipient: "other" };
  assert.equal(describeOrder(sell, false, usdc).buy, false);
  assert.equal(describeOrder(sell, false).recipient, "other");
  assert.equal(describeOrder(sell, false).remaining, allocation.amount - sell.currentAmountSold);
  assert.equal(limitDistance(false, .60, .56551), "6.1% rise needed");
  assert.equal(limitDistance(true, .6, .75), "20.0% drop needed");
  assert.equal(limitDistance(true, .6, .59), "At limit or better");
  assert.equal(limitDistance(false, .6, .61), "At limit or better");
});

test("DCA verifies the exact recipient argument, including unexpected duplicate order calls", () => {
  const tx = new Transaction();
  const address = "0x" + "ab".repeat(32);
  const call = () => tx.moveCall({ target: ORDER_CALLS.dca[1]!, arguments: [...Array.from({ length: 6 }, () => tx.pure.u64(1)), tx.pure.address(address)] });
  assert.equal(matchesDcaRecipient(tx, address), false);
  call();
  assert.equal(matchesDcaRecipient(tx, address), true);
  assert.equal(matchesDcaRecipient(tx, "0x" + "ff".repeat(32)), false);
  call();
  assert.equal(matchesDcaRecipient(tx, address), false);
});

test("an order's chart shows the market around it, never past now", () => {
  const hour = 3_600_000;
  assert.deepEqual(chartSpan(100 * hour, 100 * hour, 200 * hour), { from: 94 * hour, to: 106 * hour }, "one trade: six hours either side");
  assert.deepEqual(chartSpan(100 * hour, 124 * hour, 130 * hour), { from: 76 * hour, to: 130 * hour }, "a day of buys: a day before, then up to now");
  const minute = 60_000;
  const buys = [0, 1, 2, 3, 4].map((at) => ({ at: 100 * hour + at * minute }));
  assert.deepEqual(chartSpan(100 * hour, 100 * hour + 4 * minute, 200 * hour, buys), { from: 99.5 * hour, to: 100.5 * hour + 4 * minute }, "a minute apart: closer in, so they are not one dot");
  assert.deepEqual(chartSpan(100 * hour, 104 * hour, 200 * hour, [100, 101, 102, 103, 104].map((at) => ({ at: at * hour }))), { from: 94 * hour, to: 110 * hour }, "an hour apart: six hours either side");
});

test("an old order still gets a chart: prices kept by the day are drawn around it, not cut to one dot", () => {
  const hour = 3_600_000;
  const daily = Array.from({ length: 31 }, (_, day) => ({ at: day * 24 * hour, value: 1 + day }));
  const old = pointsAround(daily, chartSpan(200 * hour, 200 * hour, 800 * hour));
  assert.equal(old.length, 12);
  assert.ok(old[0]!.at < 200 * hour && old.at(-1)!.at > 200 * hour, "the order sits inside its chart");
  assert.deepEqual(old.map((point) => point.at), old.map((point) => point.at).toSorted((a, b) => a - b));
  const fine = Array.from({ length: 288 }, (_, i) => ({ at: i * hour / 12, value: 1 }));
  assert.ok(pointsAround(fine, { from: 6 * hour, to: 18 * hour }).every((point) => point.at >= 6 * hour && point.at <= 18 * hour), "a recent order keeps to its own span");
  assert.deepEqual(pointsAround([{ at: 50 * hour, value: 1 }], { from: 0, to: 10 * hour }), [], "prices from after the order say nothing about it");
});

test("a past price reads as the market cap of its own moment, never at today's rate", () => {
  const day = 86_400_000;
  const page = { cap: 1_000, quotePerToken: 1, quoteUsd: 4 };
  const kept = (points: Point[], span = day) => ({ points, span });
  const rates = kept([{ at: 0, value: 1 }, { at: day, value: 2 }]);
  const at = (days: number[]) => describeOrder({ ...dca, trades: [fill(days[0]! * day, "2000000000", "1000000"), fill(days[1]! * day, "3000000000", "3000000")] }, false);
  const capsOf = (order: ReturnType<typeof describeOrder>, known = rates, live: Parameters<typeof capScale>[2] = page) => pricesAsCaps(order, orderPrices(order, 6, 9), capScale(order, known, live));
  const caps = capsOf(at([0.1, 1]))!;
  assert.deepEqual(caps.fills.map((item) => item.value), [500, 500], "2 SUI at $1 and 1 SUI at $2 were the same cap");
  assert.equal(caps.average, 500);
  assert.equal(capsOf(at([0.1, 7])), null, "a trade with no rate near it keeps the whole order in prices");
  assert.equal(capsOf(at([0.1, 1]), kept([{ at: 5 * day, value: 1 }])), null, "a later rate says nothing about an earlier trade");
  assert.equal(capsOf(at([0.1, 1]), rates, { ...page, quoteUsd: null }), null);
  assert.equal(capsOf(at([0.1, 0.45]), kept([{ at: 0.98 * day, value: 2 }])), null, "a day's one price does not reach across it");
  // Astra, 2026-12-23: a five-minute history with a hole lent a trade the rate of ten hours later.
  assert.equal(capsOf(at([0.1, 1]), kept(rates.points.map((rate) => ({ ...rate, at: rate.at + 10 / 24 * day })), 300_000)), null, "each rate stands for its own five minutes");
});

test("a stablecoin's unknown rate counts as a dollar, never as whatever it is today", () => {
  const order = { ...describeOrder(dca, false), quote: USDC_COIN_TYPE };
  const scale = capScale(order, { points: [{ at: 0, value: 0.95 }], span: 300_000 }, { cap: 980, quotePerToken: 1, quoteUsd: 0.98 });
  assert.deepEqual([scale(1, 0), scale(1, 86_400_000)].map((cap) => Math.round(cap!)), [950, 1_000]);
});

test("trades that would sit on one spot of the chart are one mark, in the middle of them", () => {
  const at = (...xs: number[]) => tradeMarks(xs.map((x) => ({ x, y: x / 2 })));
  assert.deepEqual(at(10, 30, 50).map(({ first, last, x }) => [first, last, x]), [[0, 0, 10], [1, 1, 30], [2, 2, 50]]);
  assert.deepEqual(at(40, 44, 80), [{ first: 0, last: 1, x: 42, y: 21 }, { first: 2, last: 2, x: 80, y: 40 }]);
  // Astra, 2026-12-23: buys at $35K and $45K a minute apart were one mark at $40K, where nobody bought.
  assert.deepEqual(tradeMarks([{ x: 40, y: 80 }, { x: 41, y: 20 }]).map(({ first, last, y }) => [first, last, y]), [[0, 0, 80], [1, 1, 20]]);
  // $35K and $41K on a chart from $20K to $70K: 19px apart where it is 200px tall.
  assert.equal(tradeMarks([{ x: 40, y: 66 }, { x: 41, y: 56.4 }, { x: 42, y: 34 }]).length, 3);
  const many = at(...Array.from({ length: 255 }, (_, i) => 5 + 91 * i / 254));
  assert.ok(many.length > 10 && many.length <= 19, "a long run stays a row of marks, never one");
  assert.equal(many.at(-1)!.last, 254);
});

test("a market point keeps the rate it was worked out with, so its cap is the coin's own dollar price", () => {
  const history = (points: [number, string][]) => ({ tier: "5m", points } as unknown as SocialPriceHistory);
  // $4 against $2 a moment later in the same bucket; the rate before it was $1.
  const [point] = marketPoints(history([[301_000, "4"]]), history([[299_000, "1"], [302_000, "2"]]), sui);
  const rates = { points: [{ at: 299_000, value: 1 }, { at: 302_000, value: 2 }], span: 300_000 };
  // The same past point whatever the order: only an open limit's own target waits at today's rate.
  for (const order of [describeOrder(dca, false), describeOrder({ ...limit, status: "Active", finished: undefined }, true)]) {
    const scale = capScale(order, rates, { cap: 1_000, quotePerToken: 1, quoteUsd: 4 });
    assert.equal(scale(point!.value, point!.at, point!.rate), 1_000, "$4 was a $1,000 cap");
    assert.equal(scale(2, null), 2_000, "now");
  }
});

test("a trade from a minute ago reads in market cap though the history ends before it", () => {
  const minute = 60_000;
  const quote = { tier: "5m", points: [[100 * minute, "2"]], price_usd: "4", price_as_of_ms: 110 * minute } as unknown as SocialPriceHistory;
  const scale = capScale(describeOrder(dca, true), quoteRates(quote), { cap: 1_000, quotePerToken: 1, quoteUsd: 4 });
  assert.deepEqual([scale(1, 109 * minute), scale(1, 101 * minute), scale(1, 130 * minute)], [1_000, 500, null]);
  assert.deepEqual(quoteRates(undefined).points, []);
});

test("a limit reads in market cap only when the moment it traded is known", () => {
  const page = { cap: 1_000, quotePerToken: 1, quoteUsd: 4 };
  const rates = { points: [{ at: 100, value: 2 }], span: 43_200_000 };
  const caps = (raw: Partial<LimitOrder>, active = false) => {
    const order = describeOrder({ ...limit, ...raw }, active);
    return pricesAsCaps(order, orderPrices(order, 6, 9), capScale(order, rates, page));
  };
  assert.equal(caps({ status: "Filled" })?.average, 1_500, "3 SUI at $2");
  assert.equal(caps({ status: "Expired" }), null, "a part filled at an unknown time");
  assert.equal(caps({ status: "Expired", currentAmountSold: 0n, currentAmountBought: 0n })?.target, 1_250, "never traded: the cap it was set at");
  const open = caps({ status: "Active", finished: undefined }, true);
  assert.deepEqual([open?.target, open?.average], [2_500, null], "an open limit waits at today's rate, as the ticket set it");
});
