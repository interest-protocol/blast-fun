import assert from "node:assert/strict";
import { test } from "node:test";

import { WAD, type MarketOnChain } from "./chain.ts";
import { abs, BILLIONTH, largestNew, roomInMarket } from "./numbers.ts";

const NOW = 1_798_412_400_000;
const ref = { objectId: "0x1", initialSharedVersion: "1" };
const feed = (price: bigint, goodForMs: number) => ({ price, average: price, atMs: NOW - 1_000, goodForMs });
const market: MarketOnChain = {
  marketId: "0x1", symbol: "SUI", name: "Sui", refs: { clearingHouse: ref, price: ref }, paused: 0, lot: BILLIONTH / 100_000n, tick: 10_000n, bestBid: 1_999_000_000n, bestAsk: 2_001_000_000n,
  initialRatio: WAD / 15n + 1n, maintenanceRatio: WAD / 20n, takerFee: 450_000_000_000_000n, makerFee: -50_000_000_000_000n, leastOrderUsd: WAD,
  openInterest: 1_000n * WAD, mostOpenInterest: 2_000n * WAD, openInterestThreshold: 1_500n * WAD, mostShareOfOpenInterest: WAD / 2n,
  funding: { long: 0n, short: 0n, updatedAtMs: NOW, premium: 0n, everyMs: 3_600_000, periodMs: 28_800_000 }, spread: 0n, index: feed(2n * WAD, 15_000), money: feed(WAD, 30_000),
};

test("the largest size is exactly what the market still takes", () => {
  const cases: Partial<MarketOnChain>[] = [
    {}, { openInterest: 1_990n * WAD }, { openInterest: 2_000n * WAD }, { openInterestThreshold: 10n * WAD, mostShareOfOpenInterest: WAD / 10n },
    { openInterestThreshold: 10n * WAD, mostShareOfOpenInterest: WAD / 3n }, { openInterest: 7n, openInterestThreshold: 0n }, { mostShareOfOpenInterest: WAD, openInterestThreshold: 0n },
  ];
  for (const more of cases) for (const held of [0n, 90n * WAD, -90n * WAD, 700n * WAD]) {
    const here = { ...market, ...more };
    const most = largestNew(here, held);
    const fits = (size: bigint) => roomInMarket(here, held, abs(held) + size * BILLIONTH);
    if (most > 0n) assert.ok(fits(most), `${most} fits`);
    assert.ok(!fits(most + here.lot), `one lot more than ${most} doesn't`);
  }
});

test("a market with room for exactly a thousand coins takes a thousand", () => {
  assert.equal(largestNew(market, 0n), 1_000n * BILLIONTH);
});
