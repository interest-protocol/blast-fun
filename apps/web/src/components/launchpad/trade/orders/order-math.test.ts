import assert from "node:assert/strict";
import test from "node:test";

import { ORDER_CALLS, unexpectedCommand } from "./aftermath-orders.ts";
import { capAt, dcaProblem, dcaRequest, limitProblem, limitRequest, missingOrderField, orderPayChoice, orderSpendable, parseCap, placedSub, rateAt, swapEstimate, swapFloor, swapGasProblem, swapOrderProblem, swappedOrderAmount, swapPayProblem, type OrderMarket } from "./order-math.ts";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { amountWithSymbol, routedPaidText } from "#web/components/social/coins/pay-route.ts";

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

test("an order asks once for exactly the fields it still needs", () => {
  assert.equal(missingOrderField("limit", "buy", { amount: 0n, target: null }), "Set an amount and a market cap to buy at.");
  assert.equal(missingOrderField("limit", "sell", { amount: SUI, target: null }), "Set a market cap to sell at.");
  assert.equal(missingOrderField("limit", "buy", { amount: 0n, target: 9_000 }), "Enter an amount.");
  assert.equal(missingOrderField("limit", "buy", { amount: SUI, target: 9_000 }), null);
  assert.equal(missingOrderField("dca", "sell", { amount: 0n, target: null }), "Set a total to spread over the sells.");
  assert.equal(missingOrderField("dca", "buy", { amount: SUI, target: null }), null);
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

test("a typed SUI amount swapped into the quote coin keeps the keeper's gas and the network fee back, with the figures", () => {
  const keeper = 20_000_000n;
  const balance = 5n * SUI;
  const spendable = orderSpendable("buy", balance, keeper)!;
  assert.equal(spendable, balance - keeper - 30_000_000n);
  assert.equal(orderSpendable("sell", balance, keeper), balance);
  assert.equal(orderSpendable("buy", 10_000_000n, keeper), 0n);
  const pay = { symbol: "SUI", decimals: 9 };
  assert.equal(swapPayProblem(spendable, balance, spendable, pay), null);
  assert.equal(swapPayProblem(balance, balance, spendable, pay), "Not enough SUI: up to 4.95\u00a0SUI can pay, 0.05\u00a0SUI stays for gas.");
  assert.equal(swapPayProblem(11n, 10n, null, { symbol: "DEEP", decimals: 6 }), "Not enough DEEP for this amount.");
});

test("an order pays with the person's pick, else the routed default, else its own quote coin", () => {
  const view = (coinType: string, symbol: string): WalletCoinView => ({ key: coinType, coinType, symbol, name: symbol, decimals: 9, atoms: 1n, amount: 0, price: 1, value: null, iconUrl: null, round: true, presale: null });
  const usdc = view("0x" + "c".repeat(64) + "::usdc::USDC", "USDC");
  const own = view("0x2::sui::SUI", "SUI");
  assert.equal(orderPayChoice(market.quoteType, null, null), null);
  assert.equal(orderPayChoice(market.quoteType, null, usdc), usdc);
  assert.equal(orderPayChoice(market.quoteType, own, usdc), null, "picking the quote coin pays it, over the default");
});

test("a placed order's toast states the swap that funded it", () => {
  const usdcMarket = { quoteSymbol: "USDC", quoteDecimals: 6 };
  const paid = routedPaidText({ atoms: 25n * SUI, decimals: 9, symbol: "SUI" }, { atoms: 50_120_000n, decimals: 6, symbol: "USDC" });
  assert.equal(placedSub({ symbol: "SUI", decimals: 9 }, 25n * SUI, 50_120_000n, usdcMarket), `Paid ${paid}. It shows under Your orders.`);
  assert.match(paid, /SUI → 50\.12\u00a0USDC$/);
  assert.equal(placedSub({ symbol: "USDC", decimals: 6 }, 50_000_000n, null, usdcMarket), "It shows under Your orders.");
});

test("a swap into SUI places what is left after the keeper's gas and the network fee, and is refused first when that is nothing", () => {
  const keeper = 20_000_000n;
  assert.equal(swappedOrderAmount(market, SUI, keeper), SUI - keeper - 30_000_000n);
  assert.equal(swappedOrderAmount(market, 40_000_000n, keeper), 0n);
  const usdcQuote = { ...market, quoteType: "0x" + "c".repeat(64) + "::usdc::USDC", quoteSymbol: "USDC", quoteDecimals: 6, quoteUsd: 1 };
  assert.equal(swappedOrderAmount(usdcQuote, 5_000_000n, keeper), 5_000_000n, "another quote coin keeps all of it");
  // 0.02 USDC at $1 buys about 0.0357 SUI at $0.56.
  const estimate = swapEstimate(20_000n, { decimals: 6, price: 1 }, market);
  assert.equal(estimate, 35_714_285n);
  const sui = (atoms: bigint) => amountWithSymbol(atoms, 9, "SUI");
  assert.equal(swapGasProblem(market, estimate, keeper), `The swap brings about ${sui(35_714_285n)}, and the order keeps ${sui(50_000_000n)} for gas (${sui(keeper)} keeper, ${sui(30_000_000n)} network fee). Pay more.`);
  assert.equal(swapGasProblem(market, swapEstimate(10_000_000n, { decimals: 6, price: 1 }, market), keeper), null);
  assert.equal(swapGasProblem(market, null, keeper), null, "no prices: the order checks what arrived");
  assert.equal(swapEstimate(10_000_000n, { decimals: 6, price: null }, market), null);
  assert.equal(swapGasProblem(usdcQuote, 1n, keeper), null);
});

test("before an order swap, the least it brings (slippage and fee off) must leave the $5 limit minimum after gas", () => {
  const usdc = { symbol: "USDC", decimals: 6, price: 1 };
  // $5 of USDC at SUI $0.56: about 8.93 SUI, at least 8.81 SUI after 1% slippage and Blast's 0.3%, 8.73 SUI after 0.08 SUI gas.
  assert.equal(swapFloor(5_000_000n, usdc, market, 30), 8_812_499_999n);
  assert.equal(swapOrderProblem("limit", market, { amount: 5_000_000n, pay: usdc, keeper: 50_000_000n, feeBps: 30 }), "This order would get $4.89 after the swap and gas; the minimum is $5.00.");
  assert.equal(swapOrderProblem("limit", market, { amount: 6_000_000n, pay: usdc, keeper: 50_000_000n, feeBps: 30 }), null);
  assert.equal(swapOrderProblem("dca", market, { amount: 4_000_000n, pay: usdc, keeper: 50_000_000n, feeBps: 30 }), null, "DCA has no dollar minimum");
  const usdcMarket = { ...market, quoteType: "0x" + "c".repeat(64) + "::usdc::USDC", quoteSymbol: "USDC", quoteDecimals: 6, quoteUsd: 1 };
  // 9 SUI at $0.56 = $5.04, at least $4.97 after slippage and fee.
  assert.equal(swapOrderProblem("limit", usdcMarket, { amount: 9n * SUI, pay: { symbol: "SUI", decimals: 9, price: 0.56 }, keeper: 50_000_000n, feeBps: 30 }), "This order would get $4.97 after the swap; the minimum is $5.00.");
});

test("an unpriced coin cannot swap into SUI, and the gas check uses the shaved estimate", () => {
  const deep = { symbol: "DEEP", decimals: 6, price: null };
  assert.equal(swapOrderProblem("dca", market, { amount: 5_000_000n, pay: deep, keeper: 50_000_000n, feeBps: 30 }), "No price for DEEP; pay with another coin.");
  const usdcMarket = { ...market, quoteType: "0x" + "c".repeat(64) + "::usdc::USDC", quoteSymbol: "USDC", quoteDecimals: 6, quoteUsd: 1 };
  assert.equal(swapOrderProblem("limit", usdcMarket, { amount: 5_000_000n, pay: deep, keeper: 50_000_000n, feeBps: 30 }), "No price for DEEP; pay with another coin.", "a limit order cannot check its minimum");
  assert.equal(swapOrderProblem("dca", usdcMarket, { amount: 5_000_000n, pay: deep, keeper: 50_000_000n, feeBps: 30 }), null, "an unpriced DCA into another quote coin has nothing to check");
  // 0.0449 USDC brings about 0.0802 SUI, enough for 0.08 SUI gas only before slippage and fee.
  const usdc = { symbol: "USDC", decimals: 6, price: 1 };
  assert.equal(swapGasProblem(market, swapEstimate(44_900n, usdc, market), 50_000_000n), null);
  // Shaved, it rounds to the same 0.08 SUI as the gas: the words never print two equal figures as a shortfall.
  assert.match(swapOrderProblem("dca", market, { amount: 44_900n, pay: usdc, keeper: 50_000_000n, feeBps: 30 }) ?? "", /^The swap brings no more than the 0\.08\sSUI the order keeps for gas \(/);
  assert.match(swapOrderProblem("dca", market, { amount: 20_000n, pay: usdc, keeper: 50_000_000n, feeBps: 30 }) ?? "", /^The swap brings about 0\.0\d+\sSUI, and the order keeps 0\.08\sSUI for gas/);
  assert.equal(swapFloor(1_000_000n, usdc, market, 0), (swapEstimate(1_000_000n, usdc, market)! * 9_900n) / 10_000n, "without Blast's fee, only slippage comes off");
});

test("the placed toast says what went into the order and what stayed for gas after a swap into SUI", () => {
  const swapped = 12n * SUI;
  const placed = swapped - 80_000_000n;
  const paid = routedPaidText({ atoms: 25_000_000n, decimals: 6, symbol: "USDC" }, { atoms: swapped, decimals: 9, symbol: "SUI" });
  assert.equal(
    placedSub({ symbol: "USDC", decimals: 6 }, 25_000_000n, swapped, market, placed),
    `Paid ${paid}; ${amountWithSymbol(placed, 9, "SUI")} went into the order, ${amountWithSymbol(80_000_000n, 9, "SUI")} kept for gas. It shows under Your orders.`,
  );
});

test("a DCA sends each trade to the chosen Sui address, otherwise uses Aftermath's owner default", () => {
  const draft = { side: "buy", amount: 10n * SUI, trades: 5, everyMs: 3600000, limit: null } as const;
  const customRecipient = "0x" + "ab".repeat(32);
  assert.equal(dcaRequest(market, draft, "owner", null).customRecipient, undefined);
  assert.equal(dcaRequest(market, { ...draft, customRecipient }, "owner", null).customRecipient, customRecipient);
  assert.equal(dcaProblem(market, { ...draft, customRecipient }, null, null), null);
  for (const bad of ["", "0xabc", "0x" + "0".repeat(64), "0x" + "z".repeat(64)]) {
    assert.match(dcaProblem(market, { ...draft, customRecipient: bad }, null, null)!, /address/);
  }
});
