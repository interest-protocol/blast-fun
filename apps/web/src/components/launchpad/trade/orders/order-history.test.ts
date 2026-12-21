import test from "node:test";
import assert from "node:assert/strict";
import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import { Transaction } from "@mysten/sui/transactions";
import { matchesDcaRecipient, ORDER_CALLS } from "./aftermath-orders.ts";
import { limitDistance, describeOrder, marketPoints, orderList, orderPrices } from "./order-history.ts";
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
  assert.deepEqual(marketPoints(asset, history([[1010, "2"], [302000, "0"]]), sui), [{ at: 1000, value: 2 }]);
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
