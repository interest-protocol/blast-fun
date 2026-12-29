import assert from "node:assert/strict";
import { test } from "node:test";

import { WAD, type MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { holdingOf, leverageOf, liquidationPrice, markPrice, type Holding } from "@blast/core/modules/perps/aftermath/numbers.ts";
import { planClose, planFlip, planMargin, planOpen, largestNew, largestOpen, removable, roomInMarket, type Now } from "./plans.ts";

const G = 10n ** 9n;
const NOW = 1_798_412_400_000;
const usd = (cents: number) => BigInt(cents) * 10_000n;
const ref = { objectId: "0x1", initialSharedVersion: "1" };
const feed = (price: bigint, goodForMs: number) => ({ price, average: price, atMs: NOW - 1_000, goodForMs });
const market: MarketOnChain = {
  marketId: "0x1", symbol: "SUI", name: "Sui", refs: { clearingHouse: ref, price: ref }, paused: 0, lot: G / 100_000n, tick: 10_000n, bestBid: 1_999_000_000n, bestAsk: 2_001_000_000n,
  initialRatio: WAD / 15n + 1n, maintenanceRatio: WAD / 20n, takerFee: 450_000_000_000_000n, makerFee: -50_000_000_000_000n, leastOrderUsd: WAD,
  openInterest: 1_000n * WAD, mostOpenInterest: 2_000n * WAD, openInterestThreshold: 1_500n * WAD, mostShareOfOpenInterest: WAD / 2n,
  funding: { long: 0n, short: 0n, updatedAtMs: NOW, premium: 0n, everyMs: 3_600_000, periodMs: 28_800_000 }, spread: 0n, index: feed(2n * WAD, 15_000), money: feed(WAD, 30_000),
};
const book = { bids: [{ price: 1_999_000_000n, size: 60n * G }, { price: 1_995_000_000n, size: 900n * G }], asks: [{ price: 2_001_000_000n, size: 60n * G }, { price: 2_005_000_000n, size: 900n * G }] };
const nowWith = (more: Partial<MarketOnChain> = {}, holding: Holding | null = null): Now => ({ market: { ...market, ...more }, book, holding, blastFee: 0n, nowMs: NOW });
const buy = { direction: "long", spend: usd(2_000), leverage: 5, slippageBps: 50 } as const;
const refusal = (plan: object) => ("refused" in plan ? plan.refused : null);
function opened(direction: "long" | "short" = "long", leverage = 5) {
  const plan = planOpen(nowWith(), { ...buy, direction, leverage });
  assert.ok(!("refused" in plan), JSON.stringify(plan, (_, value: unknown) => (typeof value === "bigint" ? String(value) : value)));
  return plan;
}
const dollars = (value: bigint) => Number(value / 10n ** 14n) / 10_000;

test("the leverage of a ratio that the chain rounds up is the whole number again", () => {
  for (const times of [1, 2, 3, 5, 7, 15, 20, 25]) assert.equal(leverageOf((WAD + BigInt(times) - 1n) / BigInt(times)), times);
});

test("the mark price is the middle one of three, so the order book alone can't push it", () => {
  assert.equal(markPrice(market, NOW), 2n * WAD);
  assert.equal(markPrice({ ...market, bestBid: 9_000_000_000n, bestAsk: 9_100_000_000n, spread: WAD / 100n }, NOW), (201n * WAD) / 100n);
});

test("an hour of funding that ended counts before anybody settles it", () => {
  const position = { margin: 20n * WAD, base: 50n * WAD, quote: 100n * WAD, fundingLong: 0n, fundingShort: 0n, asks: 0n, bids: 0n, orders: 0, initialRatio: WAD / 5n };
  const paying = { ...market, funding: { ...market.funding, premium: WAD / 100n } };
  assert.equal(dollars(holdingOf(paying, position, NOW).margin), 20);
  assert.equal(dollars(holdingOf(paying, position, NOW + 3_600_000).margin), 19.9375);
  assert.equal(dollars(holdingOf(paying, { ...position, base: -50n * WAD, quote: -100n * WAD }, NOW + 3_600_000).margin), 20.0625);
});

test("an open fits its margin after a small move, and names what it pays and where it ends", () => {
  for (const direction of ["long", "short"] as const) {
    const plan = opened(direction);
    assert.equal(plan.size % market.lot, 0n);
    assert.ok(dollars(plan.cost) > 98 && dollars(plan.cost) < 99.6, `${direction} ${dollars(plan.cost)}`);
    assert.equal(plan.worstPrice, direction === "long" ? 2_011_000_000n : 1_989_010_000n);
    // All that the person put in, less the exchange's fee.
    assert.ok(Math.abs(dollars(plan.after.margin) - (20 - dollars(plan.cost) * 0.00045)) < 0.0002);
    const atEnd = liquidationPrice(plan.after, market)!;
    assert.ok(direction === "long" ? atEnd > (168n * WAD) / 100n && atEnd < (170n * WAD) / 100n : atEnd > (227n * WAD) / 100n && atEnd < (230n * WAD) / 100n);
  }
});

test("an open is refused when the market, the price, the leverage or the size doesn't allow it", () => {
  const long = opened().after;
  const cases = [
    [nowWith({ paused: 1 }), {}, "market_closed"], [nowWith({ index: feed(2n * WAD, 500) }), {}, "price_stale"], [nowWith({ money: feed(WAD, 500) }), {}, "price_stale"],
    [nowWith(), { leverage: 16 }, "perps_leverage"], [nowWith(), { leverage: null }, "perps_leverage"], [nowWith(), { spend: usd(10) }, "too_small"],
    [nowWith({ bestAsk: null }), {}, "no_liquidity"], [nowWith(), { spend: usd(90_000) }, "no_liquidity"], [nowWith({ openInterest: 1_990n * WAD }), {}, "market_full"],
    [nowWith({ openInterest: 60n * WAD, openInterestThreshold: 10n * WAD, mostShareOfOpenInterest: WAD / 10n }), {}, "market_full"],
    [nowWith({}, long), { direction: "short" }, "other_direction_open"], [nowWith({}, long), { leverage: 3 }, "perps_leverage"],
  ] as const;
  for (const [now, ask, code] of cases) assert.equal(refusal(planOpen(now, { ...buy, ...ask })), code);
});

test("the least money that a small order names works, and a cent less doesn't", () => {
  const plan = planOpen(nowWith(), { ...buy, spend: usd(10) });
  assert.ok("least" in plan && plan.least);
  assert.equal(refusal(planOpen(nowWith(), { ...buy, spend: plan.least })), null);
  assert.equal(refusal(planOpen(nowWith(), { ...buy, spend: plan.least - usd(1) })), "too_small");
});

test("the worst price of a sale is never a step below what was allowed", () => {
  // 0.5% below 1.99900001 is 1.98900500995, which is above a step of a billionth.
  const plan = planClose({ market: { ...market, bestBid: 1_999_000_010n, tick: 1n }, holding: opened().after, book, blastFee: 0n, nowMs: NOW }, { shareBps: 10_000, slippageBps: 50, free: 0n });
  assert.ok(!("refused" in plan));
  assert.equal(plan.worstPrice, 1_989_005_010n);
});

test("a full close brings the margin and the free money, and at the worst price still the least", () => {
  const plan = planClose(nowWith({}, opened().after), { shareBps: 10_000, slippageBps: 50, free: usd(300) });
  assert.ok(!("refused" in plan));
  const [returns, least] = [Number(plan.returns) / 1e6, Number(plan.least) / 1e6];
  assert.ok(returns > 22.8 && returns < 23 && least > 22.2 && least < returns, `${returns} ${least}`);
  assert.equal(plan.after, null);
});

test("a part gives back one exact amount that leaves the rest enough", () => {
  const now = nowWith({}, opened().after);
  const plan = planClose(now, { shareBps: 5_000, slippageBps: 50, free: usd(300) });
  assert.ok(!("refused" in plan) && plan.after);
  assert.equal(plan.returns, plan.least);
  // The account's free money isn't the position's, so it stays.
  assert.ok(plan.returns > usd(900) && plan.returns < usd(1_000), String(plan.returns));
  assert.equal(refusal(planClose(nowWith(), { shareBps: 5_000, slippageBps: 50, free: 0n })), "already_gone");
});

test("a flip keeps the size, and asks only for the margin that is missing", () => {
  const long = opened().after;
  const plan = planFlip(nowWith({}, long), { leverage: null, slippageBps: 50 });
  assert.ok(!("refused" in plan));
  assert.equal(plan.after.base, -long.base);
  assert.ok(plan.add > 0n && plan.add < usd(200), String(plan.add));
  const lower = planFlip(nowWith({}, long), { leverage: 10, slippageBps: 50 });
  assert.ok(!("refused" in lower) && lower.add === 0n);
});

test("margin can leave only when the leverage doesn't need it, also after a small move", () => {
  const long = opened().after;
  assert.equal(removable(nowWith({}, long)), 0n);
  const richer = planMargin(nowWith({}, long), usd(500));
  assert.ok(!("refused" in richer));
  const most = removable(nowWith({}, richer.after));
  assert.ok(most > usd(400) && most < usd(500), String(most));
  assert.equal(refusal(planMargin(nowWith({}, richer.after), -most)), null);
  assert.equal(refusal(planMargin(nowWith({}, richer.after), -most - usd(1))), "margin_too_low");
  // A waiting order asks for margin as if it had filled.
  assert.equal(removable(nowWith({}, { ...richer.after, bids: 50n * WAD })), 0n);
});

test("the largest size is exactly what the market still takes", () => {
  const cases: Partial<MarketOnChain>[] = [
    {}, { openInterest: 1_990n * WAD }, { openInterest: 2_000n * WAD }, { openInterestThreshold: 10n * WAD, mostShareOfOpenInterest: WAD / 10n },
    { openInterestThreshold: 10n * WAD, mostShareOfOpenInterest: WAD / 3n }, { openInterest: 7n, openInterestThreshold: 0n }, { mostShareOfOpenInterest: WAD, openInterestThreshold: 0n },
  ];
  for (const more of cases) for (const held of [0n, 90n * WAD, -90n * WAD, 700n * WAD]) {
    const here = { ...market, ...more };
    const most = largestNew(here, held);
    const grown = (size: bigint) => held + (held < 0n ? -1n : 1n) * size * G;
    if (most > 0n) assert.ok(roomInMarket(here, held, grown(most)), `${most} fits`);
    assert.ok(!roomInMarket(here, held, grown(most + 2n * here.lot)), `more than ${most} doesn't`);
  }
});

test("the largest order is what the book offers near the best price, and unknown without the book", () => {
  assert.equal(dollars(largestOpen(nowWith(), "long", 50)!), 1_924.56);
  assert.equal(dollars(largestOpen(nowWith(), "short", 10)!), 119.94);
  assert.equal(dollars(largestOpen(nowWith({ openInterest: 1_990n * WAD }), "long", 50)!), 20.01);
  assert.equal(largestOpen({ ...nowWith(), book: null }, "long", 50), null);
});
