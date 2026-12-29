import assert from "node:assert/strict";
import { test } from "node:test";

import { WAD, type MarketOnChain, type PositionOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { waitingOrderId } from "./lists.ts";
import { planHolding, planMarket } from "./waiting-state.ts";

const G = 10n ** 9n;
const NOW = 1_798_415_000_000;
const HOUR = 3_600_000;
const feed = { price: 2n * WAD, average: 2n * WAD, atMs: NOW, goodForMs: HOUR };
const market = {
  marketId: `0x${"a9".repeat(32)}`, tick: 10_000n, lot: 10_000n, bestBid: 1_999_000_000n, bestAsk: 2_001_000_000n, initialRatio: 66_666_666_666_666_667n, leastOrderUsd: WAD, maintenanceRatio: 40_000_000_000_000_000n,
  takerFee: 450_000_000_000_000n, makerFee: -50_000_000_000_000n, funding: { long: WAD / 100n, short: 0n, updatedAtMs: NOW, premium: 0n, everyMs: HOUR, periodMs: 24 * HOUR }, spread: 0n,
  index: feed, money: { ...feed, price: WAD, average: WAD },
} as MarketOnChain;
/** Long 50 from $2.10 at 5x, with a waiting buy of 10. */
const position: PositionOnChain = { margin: 30n * WAD + 999_999_999_999n, base: 50n * WAD, quote: 105n * WAD, fundingLong: 0n, fundingShort: 0n, asks: 0n, bids: 10n * WAD, orders: 1, initialRatio: WAD / 5n };
const NUMBER = (((1n << 64n) - 1n - 1_900_000_000n) << 64n) + 7n;
const ask = {
  account: 7n, pending: [{ orderId: NUMBER, currentSize: 10n * G, initialSize: 40n * G }], onChain: new Map([[waitingOrderId(market.marketId, NUMBER), { account: 7n, left: 10n * G, reduceOnly: false, expiresAtMs: null, clientId: "8" }]]),
  marginOf: (id: string) => (id === "8" ? 16_000_000n : null), tickets: [], nowMs: NOW,
};

test("a market's numbers keep their size: price, fees and the highest leverage", () => {
  const plan = planMarket({ market, book: { bids: [{ price: 1_999_000_000n, size: 30_500_000_000n }], asks: [] }, holding: null, blastFee: 500_000_000_000_000n, nowMs: NOW });
  assert.deepEqual([plan.mark, plan.mostLeverage, plan.fees, plan.bids], [2n * G, 15, { taken: 450n, waited: -50n, blast: 500n }, [{ price: 1_999_000_000n, size: 30_500_000_000n }]]);
});

test("a holding counts whole atoms of margin, and the funding that is due is already gone from it", () => {
  assert.deepEqual(planHolding(market, position, ask), {
    base: 50n * G, margin: 29_500_000n, profit: -5_000_000n, leverage: 5, tickets: [],
    orders: [{ number: NUMBER, side: "buy", reduceOnly: false, left: 10n * G, full: 40n * G, margin: 16_000_000n }],
  });
});

test("nothing is planned while the lists and Sui don't agree", () => {
  assert.equal(planHolding(market, { ...position, orders: 2 }, ask), null);
  assert.equal(planHolding(market, { ...position, bids: 9n * WAD }, ask), null);
  assert.equal(planHolding(market, position, { ...ask, onChain: new Map() }), null);
  const id = waitingOrderId(market.marketId, NUMBER);
  const found = ask.onChain.get(id)!;
  for (const other of [{ ...found, account: 8n }, { ...found, left: 9n * G }]) assert.equal(planHolding(market, position, { ...ask, onChain: new Map([[id, other]]) }), null);
});

test("our number on two orders names neither of them, so neither brings back more than it frees", () => {
  const twin = NUMBER + 1n;
  const found = ask.onChain.get(waitingOrderId(market.marketId, NUMBER))!;
  const both = planHolding(market, { ...position, orders: 2, bids: 20n * WAD }, {
    ...ask, pending: [...ask.pending, { ...ask.pending[0]!, orderId: twin }], onChain: new Map([...ask.onChain, [waitingOrderId(market.marketId, twin), found]]),
  });
  assert.deepEqual(both!.orders.map(({ margin }) => margin), [null, null]);
});
