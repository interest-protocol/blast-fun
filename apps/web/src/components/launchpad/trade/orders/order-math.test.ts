import assert from "node:assert/strict";
import test from "node:test";

import { ORDER_CALLS, unexpectedCommand } from "./aftermath-orders.ts";
import { capAt, dcaProblem, dcaRequest, limitProblem, limitRequest, parseCap, rateAt, type OrderMarket } from "./order-math.ts";

// A coin at $13.7K: 0.0000005 SUI per token, SUI at $0.56.
const market: OrderMarket = {
  coinType: "0xabc::joey::JOEY", symbol: "JOEY", decimals: 6,
  quoteType: "0x2::sui::SUI", quoteSymbol: "SUI", quoteDecimals: 9,
  cap: 13_700, quotePerToken: 0.0000005, quoteUsd: 0.56,
};
const wallet = `0x${"1".repeat(64)}`;
const SUI = 1_000_000_000n;

test("a market-cap trigger converts to Aftermath's output-per-input rate and back", () => {
  // Buying at a quarter lower cap gets a third more tokens per SUI than now.
  assert.equal(rateAt(market, "buy", 13_700 * 0.75).toFixed(0), String(Math.round((1 / 0.0000005) / 0.75)));
  // Selling at 2x gets twice the SUI per token.
  assert.equal(rateAt(market, "sell", 27_400), 0.000001);
  for (const side of ["buy", "sell"] as const) assert.ok(Math.abs(capAt(market, side, rateAt(market, side, 9_000)) - 9_000) < 1e-6);
});

test("limit orders carry the trigger, the stop loss and Blast's fee", () => {
  const fee = { feeBps: 30, feeRecipient: wallet };
  const sell = limitRequest(market, { side: "sell", amount: 20_000_000_000n, target: 27_400, stop: 9_590, expiryMs: 86_400_000 }, wallet, fee);
  assert.equal(sell.allocateCoinType, market.coinType);
  assert.equal(sell.buyCoinType, market.quoteType);
  assert.ok(sell.outputToInputStopLossExchangeRate! < sell.outputToInputExchangeRate);
  assert.deepEqual(sell.integratorFee, fee);
  const buy = limitRequest(market, { side: "buy", amount: 10n * SUI, target: 10_000, stop: null, expiryMs: 86_400_000 }, wallet, null);
  assert.equal(buy.allocateCoinType, market.quoteType);
  assert.equal(buy.integratorFee, undefined);
  assert.equal(buy.outputToInputStopLossExchangeRate, undefined);
});

test("a limit order is refused on the wrong side of the cap, under $5, or without SUI for its keeper", () => {
  const draft = { side: "buy" as const, amount: 10n * SUI, target: 10_000, stop: null, expiryMs: 1 };
  assert.equal(limitProblem(market, draft, 20n * SUI, 20n * SUI), null);
  assert.match(limitProblem(market, { ...draft, target: 20_000 }, null, null)!, /below now/);
  assert.match(limitProblem(market, { ...draft, amount: 5n * SUI }, null, null)!, /\$5/);
  assert.match(limitProblem(market, draft, 20n * SUI, 10n * SUI)!, /network fees/);
});

test("DCA splits the total into equal parts and bounds each part by the cap limit", () => {
  const request = dcaRequest(market, { side: "buy", amount: 10n * SUI + 3n, trades: 5, everyMs: 3_600_000, limit: 27_400 }, wallet, null);
  assert.equal(request.coinPerTradeAmount, 2n * SUI);
  assert.equal(request.allocateCoinAmount, 10n * SUI);
  // Above $27.4K each 2 SUI buys fewer than 2 ÷ 0.000001 tokens: that is the floor.
  assert.equal(request.strategy?.minPrice, 2_000_000n * 1_000_000n);
  assert.match(dcaProblem(market, { side: "buy", amount: 10n * SUI, trades: 5, everyMs: 1, limit: 9_000 }, null, null)!, /above/);
});

test("typed market caps accept suffixes", () => {
  assert.equal(parseCap("20k"), 20_000);
  assert.equal(parseCap("$1.5M"), 1_500_000);
  assert.equal(parseCap("abc"), null);
});

test("a switched-on stop loss or DCA limit with no cap blocks the order instead of dropping it", () => {
  assert.equal(limitProblem(market, { side: "sell", amount: 20_000_000_000n, target: 27_400, stop: null, stopOn: true, expiryMs: 1 }, null, null), "Set a stop-loss market cap.");
  assert.equal(dcaProblem(market, { side: "buy", amount: 10n * SUI, trades: 5, everyMs: 1, limit: null, limitOn: true }, null, null), "Set a market cap limit.");
});

test("only Aftermath's order calls may be signed", () => {
  const call = (target: string) => {
    const [pkg, module, fn] = target.split("::") as [string, string, string];
    return { $kind: "MoveCall", MoveCall: { package: pkg, module, function: fn } };
  };
  const redeem = call("0x0000000000000000000000000000000000000000000000000000000000000002::coin::redeem_funds");
  assert.equal(unexpectedCommand("limit", [redeem, redeem, call(ORDER_CALLS.limit[1]!)]), null);
  assert.equal(unexpectedCommand("dca", [redeem, call(ORDER_CALLS.dca[1]!)]), null);
  assert.match(unexpectedCommand("dca", [redeem, call(ORDER_CALLS.limit[1]!)])!, /create_order_with_integrator_fee/);
  assert.equal(unexpectedCommand("limit", [redeem, { $kind: "TransferObjects" }]), "TransferObjects");
});
