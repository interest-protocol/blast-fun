import assert from "node:assert/strict";
import { test } from "node:test";

import { marginNeed, planLeverage, planLimitClose, planLimitOpen, planRemoval, planTakeBack, type PlanHolding, type PlanMarket, type PlanOrder } from "./waiting-plans.ts";

const G = 10n ** 9n;
const usd = (cents: number) => BigInt(cents) * 10_000n;
const WEEK = 604_800;
const market: PlanMarket = {
  tick: 100_000n, lot: G / 10n, mostLeverage: 20, mark: 1_820_000_000n, money: G, leastOrder: usd(100),
  bids: [{ price: 1_819_000_000n, size: 30n * G }, { price: 1_810_000_000n, size: 500n * G }],
  asks: [{ price: 1_821_000_000n, size: 30n * G }, { price: 1_830_000_000n, size: 500n * G }],
  fees: { taken: 450n, waited: -50n, blast: 500n },
};
const order = (more: Partial<PlanOrder> = {}): PlanOrder => ({ number: 1n, side: "buy", reduceOnly: false, left: 50n * G, full: 50n * G, margin: usd(2_000), ...more });
const holding = (more: Partial<PlanHolding> = {}): PlanHolding => ({ base: 0n, margin: usd(2_000), profit: 0n, leverage: 5, orders: [], tickets: [], ...more });
const open = { direction: "long", spend: usd(2_000), leverage: 5, limit: 1_700_000_000n, mode: "standard", expiresInSeconds: WEEK } as const;
const refusal = (plan: object) => ("refused" in plan ? plan.refused : null);

test("the margin of a new limit order covers it at the market's price, with the fees and room for a move", () => {
  for (const [direction, limit] of [["long", 1_700_000_000n], ["short", 1_950_000_000n], ["long", 1_850_000_000n]] as const) {
    const plan = planLimitOpen(market, null, { ...open, direction, limit });
    assert.ok(!("refused" in plan));
    const side = direction === "long" ? "buy" as const : "sell" as const;
    const need = marginNeed(0n, [order({ side, left: plan.size })], { ...market, mark: limit > market.mark ? limit : market.mark }, 5) + plan.feeIfTaken + (limit === 1_850_000_000n ? (plan.size * (limit - market.mark)) / 10n ** 12n : 0n);
    assert.ok(need <= usd(2_000) && need > usd(1_950), `${direction} needs ${need}`);
    assert.equal(plan.size % market.lot, 0n);
  }
});

test("a limit is rounded in the person's favour, and only what the book offers there fills at once", () => {
  const buy = planLimitOpen(market, null, { ...open, limit: 1_825_099_999n });
  const sell = planLimitOpen(market, null, { ...open, direction: "short", limit: 1_812_000_001n });
  assert.ok(!("refused" in buy) && !("refused" in sell));
  assert.deepEqual([buy.limit, buy.fillsNow, sell.limit, sell.fillsNow], [1_825_000_000n, 30n * G, 1_812_100_000n, 30n * G]);
  assert.equal(refusal(planLimitOpen(market, null, { ...open, limit: 1_825_000_000n, mode: "post_only" })), "limit_fills_now");
});

test("the least money that is named for a small order works, and a cent less doesn't", () => {
  // The market already lacks money here, so that comes on top.
  const losing = holding({ base: 50n * G, margin: usd(1_500), leverage: 5 });
  for (const held of [null, losing]) {
    const ask = { ...open, leverage: held ? null : 5 };
    const small = planLimitOpen(market, held, { ...ask, spend: 1n });
    assert.ok("refused" in small && small.refused === "too_small");
    assert.equal(refusal(planLimitOpen(market, held, { ...ask, spend: small.least! })), null);
    assert.equal(refusal(planLimitOpen(market, held, { ...ask, spend: small.least! - usd(1) })), "too_small");
  }
});

test("a limit order never turns a position, never waits beside a stop, and keeps the market's leverage", () => {
  const long = holding({ base: 50n * G });
  assert.equal(refusal(planLimitOpen(market, long, { ...open, direction: "short", limit: 1_950_000_000n, leverage: null })), "other_direction_open");
  assert.equal(refusal(planLimitOpen(market, holding({ orders: [order()] }), { ...open, direction: "short", limit: 1_950_000_000n, leverage: null })), "other_direction_open");
  assert.equal(refusal(planLimitOpen(market, { ...long, tickets: ["0x1"] }, { ...open, leverage: null })), "stop_is_set");
  assert.equal(refusal(planLimitOpen(market, long, { ...open, leverage: 10 })), "perps_leverage");
  assert.equal(refusal(planLimitOpen(market, null, { ...open, leverage: 21 })), "perps_leverage");
  assert.equal(refusal(planLimitOpen(market, null, { ...open, leverage: null })), "perps_leverage");
  // A limit that takes profit is on the other side, but only reduces.
  assert.equal(refusal(planLimitOpen(market, { ...long, orders: [order({ side: "sell", reduceOnly: true, left: 25n * G })] }, { ...open, leverage: null })), null);
});

test("no order that opens waits beside orders that close the whole position", () => {
  const long = holding({ base: 50n * G });
  const reduces = (left: bigint, number = 1n) => order({ number, side: "sell", reduceOnly: true, left });
  assert.equal(refusal(planLimitOpen(market, { ...long, orders: [reduces(30n * G), reduces(20n * G, 2n)] }, { ...open, leverage: null })), "order_is_waiting");
  const close = { limit: 1_950_000_000n, mode: "standard", expiresInSeconds: WEEK } as const;
  const adding = { ...long, orders: [order({ number: 3n, left: 10n * G }), reduces(20n * G)] };
  assert.equal(refusal(planLimitClose(market, adding, { ...close, shareBps: 5_000 })), null);
  assert.equal(refusal(planLimitClose(market, adding, { ...close, shareBps: 6_000 })), "order_is_waiting");
  assert.equal(refusal(planLimitClose(market, long, { ...close, shareBps: 10_000 })), null);
});

test("what an earlier position left is cancelled with a new order", () => {
  const plan = planLimitOpen(market, holding({ margin: 0n, tickets: ["0x1"], orders: [order({ number: 7n, side: "sell", reduceOnly: true })] }), open);
  assert.ok(!("refused" in plan));
  assert.deepEqual([plan.cancelTickets, plan.cancelOrders, plan.margin], [["0x1"], [7n], usd(2_000)]);
});

test("a wrong expiry, a price that looks like a mistake and too many orders are refused", () => {
  assert.equal(refusal(planLimitOpen(market, null, { ...open, expiresInSeconds: 60 })), "expiry_wrong");
  assert.equal(refusal(planLimitOpen(market, null, { ...open, limit: 17_000_000_000n })), "limit_too_far");
  assert.equal(refusal(planLimitOpen(market, null, { ...open, limit: 170_000_000n })), "limit_too_far");
  assert.equal(refusal(planLimitOpen(market, holding({ orders: Array.from({ length: 20 }, (_, index) => order({ number: BigInt(index) })) }), { ...open, leverage: null })), "too_many_waiting");
});

test("a limit that closes is on the other side and no larger than its share", () => {
  const terms = { limit: 2_100_000_000n, mode: "post_only", expiresInSeconds: WEEK } as const;
  const half = planLimitClose(market, holding({ base: 54_300_000_000n }), { ...terms, shareBps: 5_000 });
  assert.ok(!("refused" in half));
  assert.equal(half.size, 27_100_000_000n);
  assert.equal(refusal(planLimitClose(market, holding(), { ...terms, shareBps: 10_000 })), "already_gone");
  assert.equal(refusal(planLimitClose(market, holding({ base: -54n * G }), { ...terms, shareBps: 10_000 })), "limit_too_far");
  assert.equal(refusal(planLimitClose(market, holding({ base: G }), { ...terms, shareBps: 1_000 })), "too_small");
});

test("the last order brings all margin back, and one of several only its own", () => {
  const both = holding({ margin: usd(4_000), orders: [order(), order({ number: 2n, left: 25n * G })] });
  assert.deepEqual(planRemoval(market, both, [1n, 2n]), { orders: [1n, 2n], returns: usd(4_000) });
  // Half of the second one filled, so it holds half of its margin.
  assert.deepEqual(planRemoval(market, { ...both, base: 25n * G }, [2n]), { orders: [2n], returns: usd(1_000) });
  assert.equal(refusal(planRemoval(market, both, [1n, 3n])), "already_gone");
  assert.equal(refusal(planRemoval(market, both, [1n, 1n])), "already_gone");
});

test("a cancel leaves the position what it needs, and a loss first takes from what comes back", () => {
  const position = holding({ base: 50n * G, margin: usd(4_000), profit: -usd(500), orders: [order()] });
  const plan = planRemoval(market, position, [1n]);
  assert.ok(!("refused" in plan));
  const need = marginNeed(50n * G, [], market, 5);
  assert.ok(position.margin - plan.returns + position.profit >= need);
  assert.equal(plan.returns, usd(3_500) - (need * 101n) / 100n);
  // A profit is not paid out with an order.
  assert.deepEqual(planRemoval(market, { ...position, profit: usd(5_000) }, [1n]), { orders: [1n], returns: usd(2_000) });
  assert.deepEqual(planRemoval(market, { ...position, profit: -usd(3_000) }, [1n]), { orders: [1n], returns: 0n });
});

test("an order that only reduces gives no money back, and one from somewhere else what it adds to the need", () => {
  const closing = order({ side: "sell", reduceOnly: true, margin: null });
  assert.deepEqual(planRemoval(market, holding({ base: 50n * G, margin: usd(4_000), orders: [closing] }), [1n]), { orders: [1n], returns: 0n });
  const foreign = planRemoval(market, holding({ base: 50n * G, margin: usd(9_000), orders: [order({ margin: null })] }), [1n]);
  assert.deepEqual(foreign, { orders: [1n], returns: marginNeed(50n * G, [], market, 5) });
});

test("take back empties a market without a position, also when no order is left", () => {
  assert.deepEqual(planTakeBack(holding({ margin: 19_999_999n })), { orders: [], returns: 19_999_999n });
  assert.deepEqual(planTakeBack(holding({ orders: [order(), order({ number: 2n })] })), { orders: [1n, 2n], returns: usd(2_000) });
  assert.equal(refusal(planTakeBack(holding({ base: G }))), "position_open");
  assert.equal(refusal(planTakeBack(holding({ margin: 0n }))), "already_gone");
});

test("a lower leverage brings the margin it needs, a higher one frees some", () => {
  const position = holding({ base: 50n * G });
  const lower = planLeverage(market, position, { leverage: 2, takeOut: 0n });
  assert.ok(!("refused" in lower));
  assert.ok(lower.margin >= marginNeed(position.base, [], market, 2));
  assert.deepEqual([lower.spend % usd(1), lower.returns, lower.mostReturns], [0n, 0n, 0n]);
  const higher = planLeverage(market, position, { leverage: 10, takeOut: usd(1_000) });
  assert.ok(!("refused" in higher));
  assert.deepEqual([higher.spend, higher.returns, higher.margin], [0n, usd(1_000), usd(1_000)]);
  assert.equal(refusal(planLeverage(market, position, { leverage: 10, takeOut: higher.mostReturns + 1n })), "margin_too_low");
  assert.equal(refusal(planLeverage(market, position, { leverage: 4, takeOut: usd(1) })), "margin_too_low");
  assert.equal(refusal(planLeverage(market, position, { leverage: 21, takeOut: 0n })), "perps_leverage");
});

test("a fill far past the market still has the margin that the contract counts with its loss", () => {
  const at = { ...market, mark: 100n * G, tick: 10_000_000n, lot: G / 1_000n, bids: [], asks: [{ price: 101n * G, size: 100n * G }] };
  for (const [direction, limit] of [["long", 101n * G], ["short", 99n * G]] as const) {
    const plan = planLimitOpen(at, null, { ...open, direction, limit, spend: usd(10_000), leverage: 10 });
    assert.ok(!("refused" in plan));
    const loss = (plan.size * G) / 10n ** 12n;
    const need = marginNeed(plan.size, [], at, 10);
    assert.ok(plan.spend - plan.feeIfTaken - loss >= need, `${direction} has ${plan.spend - plan.feeIfTaken - loss} of ${need}`);
  }
});

test("a sale's fee is on the better price it can get, and an order that only waits never pays for taking", () => {
  const terms = { limit: 1_800_000_000n, expiresInSeconds: WEEK, shareBps: 10_000 } as const;
  const sale = planLimitClose(market, holding({ base: 100n * G }), { ...terms, mode: "standard" });
  const waits = planLimitClose(market, holding({ base: 100n * G }), { ...terms, limit: 2_100_000_000n, mode: "post_only" });
  assert.ok(!("refused" in sale) && !("refused" in waits));
  assert.deepEqual([sale.feeIfTaken, sale.blast], [172_805n, 90_950n]);
  assert.deepEqual([waits.feeIfTaken, waits.blast], [94_500n, 105_000n]);
});

test("money is counted at what a USDC is worth", () => {
  const cheap = { ...market, money: (G * 98n) / 100n };
  assert.equal(marginNeed(50n * G, [], cheap, 5), 18_571_429n);
  const [whole, less] = [market, cheap].map((each) => planLimitOpen(each, null, open));
  assert.ok(!("refused" in whole!) && !("refused" in less!));
  assert.ok(less.size < whole.size);
});
