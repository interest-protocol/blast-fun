import assert from "node:assert/strict";
import test from "node:test";

import { contribute, funding } from "@blast/core/modules/robinhood/campaign.ts";
import { inspectMarket } from "./monitor.ts";
import { nextStep, type CampaignSnapshot } from "./plan.ts";
import { currentQuote, evaluate, type Quote } from "./quotes.ts";

const USDC = 1_000_000n;
const budget = { minimum: USDC, liquidity: 200n * USDC, trading: 100n * USDC, serviceFee: 25n * USDC };
const TARGET = funding(budget, 0n).target;
const initial: CampaignSnapshot = {
  migrated: true, budget, dispatch: "absent", donated: TARGET, deployment: "absent", bridge: "absent",
  lockedPosition: "absent", settlement: "absent", authority: "unknown",
};
const deployed: CampaignSnapshot = { ...initial, deployment: "verified", authority: "sealed" };
const dispatched: CampaignSnapshot = { ...deployed, dispatch: "verified" };
const bridged: CampaignSnapshot = { ...dispatched, bridge: "verified" };
const locked: CampaignSnapshot = { ...bridged, lockedPosition: "verified" };
const live: CampaignSnapshot = { ...locked, settlement: "verified" };

test("campaign is capped and the last sub-dollar remainder can close it", () => {
  assert.equal(TARGET, 325n * USDC);
  const raised = contribute(budget, 0n, TARGET - 1n);
  assert.equal(funding(budget, raised).percent, 99.99);
  assert.equal(contribute(budget, raised, 1n), TARGET);
  for (const [balance, amount] of [[0n, -1n], [0n, USDC - 1n], [raised, 2n], [TARGET, 1n]]) {
    assert.throws(() => contribute(budget, balance, amount), RangeError);
  }
  assert.throws(() => funding(budget, -1n), RangeError);
  assert.throws(() => funding(budget, TARGET + 1n), RangeError);
});

test("reconstruct progress from receipts, never pay a fee before LP lock", () => {
  assert.equal(nextStep({ ...initial, migrated: false }), "wait");
  assert.equal(nextStep({ ...initial, donated: TARGET - 1n }), "wait");
  assert.deepEqual([initial, deployed, dispatched, bridged, locked, live].map(nextStep),
    ["prepare", "dispatch", "bridge", "provide-liquidity", "settle", "monitor"]);
  assert.equal(nextStep({ ...locked, settlement: "pending" }), "wait");
  assert.equal(nextStep({ ...deployed, dispatch: "pending" }), "wait");
  assert.equal(nextStep({ ...deployed, bridge: "verified" }), "halt");
  assert.equal(nextStep({ ...dispatched, bridge: "pending" }), "wait");
  assert.equal(nextStep({ ...initial, budget: { ...budget, serviceFee: 0n }, donated: 300n * USDC }), "prepare");
  assert.throws(() => funding({ ...budget, trading: 1n << 64n }, 0n));
  assert.equal(nextStep({ ...deployed, lockedPosition: "verified" }), "halt");
  assert.equal(nextStep({ ...live, deployment: "conflict" }), "halt");
  assert.equal(nextStep({ ...live, authority: "mutable" }), "halt");
  assert.equal(nextStep({ ...deployed, authority: "unknown" }), "wait");
});

const sui: Quote = {
  market: "sui", coin: "example", amount: 10n, observedMs: 950, expiresMs: 1200,
  buyMaxUsdc: 10n * USDC, sellMinUsdc: 9n * USDC, availableCoin: 10n, availableUsdc: 50n * USDC,
};
const hood: Quote = { ...sui, market: "robinhood", buyMaxUsdc: 13n * USDC, sellMinUsdc: 12n * USDC };
const costs = { gasUsdc: 100_000n, rebalanceUsdc: 400_000n, bufferUsdc: 500_000n };

test("decline bad quotes, stale data, thin inventory and marginal trades", () => {
  const check = (sell: Partial<Quote>) => evaluate(sui, { ...hood, ...sell }, costs, 1000, 100).status;
  assert.equal(check({ amount: 9n }), "invalid");
  assert.equal(check({ coin: "different" }), "invalid");
  assert.equal(check({ market: "sui" }), "invalid");
  assert.equal(check({ expiresMs: 1000 }), "stale");
  assert.equal(check({ observedMs: 899 }), "stale");
  assert.equal(check({ observedMs: 1001 }), "stale");
  assert.equal(check({ availableCoin: 9n }), "insufficient-inventory");
  assert.equal(check({ sellMinUsdc: 11n * USDC }), "skip");
  assert.equal(check({ sellMinUsdc: 11n * USDC + 1n }), "opportunity");
  assert.equal(evaluate({ ...sui, availableUsdc: 10n * USDC }, hood, costs, 1000, 100).status, "insufficient-inventory");
});

test("watch both directions only after settlement, and respect shutdown", async () => {
  const controller = new AbortController();
  const watch = {
    coin: sui.coin, read: async () => live, maxAgeMs: 100,
    quotes: async () => ({ sui, robinhood: hood, toSui: costs, toRobinhood: costs }),
  };
  const result = await inspectMarket(watch, controller.signal, () => 1000);
  assert.equal(result.buyOnSui?.status, "opportunity");
  assert.equal(result.buyOnSui?.netUsdc, 1_500_000n);
  assert.equal(result.buyOnRobinhood?.status, "skip");
  assert.equal((await inspectMarket({ ...watch, coin: "other" }, controller.signal)).step, "halt");
  assert.equal((await inspectMarket({ ...watch, read: async () => initial,
    quotes: async () => assert.fail("unexpected market read") }, controller.signal)).step, "prepare");
  controller.abort();
  await assert.rejects(inspectMarket(watch, controller.signal), { name: "AbortError" });
});

test("opportunities expire before the next poll and retain exact transferable size", () => {
  const quote = evaluate(sui, hood, costs, 1000, 100);
  assert.equal(quote.amount, 10n);
  assert.equal(quote.coin, sui.coin);
  assert.equal(quote.validUntilMs, 1051);
  assert.equal(currentQuote(quote, 1050).status, "opportunity");
  assert.equal(currentQuote(quote, 1051).status, "stale");
  assert.equal(currentQuote(quote, 900).status, "stale");
  const short = evaluate(sui, { ...hood, expiresMs: 1001 }, costs, 1000, 100);
  assert.equal(currentQuote(short, 1001).status, "stale");
});
