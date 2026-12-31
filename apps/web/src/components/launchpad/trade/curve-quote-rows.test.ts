import assert from "node:assert/strict";
import test from "node:test";

import { curveFees, curveRate } from "./curve-quote-rows.ts";

const SUI = { coinType: "0x2::sui::SUI", decimals: 9, symbol: "SUI", iconUrl: null };
const JOEY = { symbol: "JOEY", decimals: 6, quote: SUI };

test("the rate counts what a buy spent, not what it gets back", () => {
  assert.equal(curveRate("10", JOEY, JOEY, "buy", 1_000_000_000n), "1 SUI = 100 JOEY");
  assert.equal(curveRate("1,010", JOEY, JOEY, "buy", 1_000_000_000n, "1,000 SUI"), "1 SUI = 100 JOEY", "the last buy on a curve");
  const paidInSui = { symbol: "SUI", decimals: 9, quote: { ...SUI } };
  assert.equal(curveRate("1,010", paidInSui, JOEY, "buy", 1_000_000_000n, "1,000 SUI"), "1 SUI = 100 JOEY", "the coin page names the pay coin itself");
  const usdc = { ...JOEY, quote: { ...SUI, coinType: "0x5::usdc::USDC", symbol: "USDC", decimals: 6 } };
  assert.equal(curveRate("10", usdc, JOEY, "buy", 1_000_000_000n, "1 SUI"), null, "a refund in another coin than the payment");
});

test("a curve trade's fees are read back from its own words, in dollars where the coin has a price", () => {
  const each = { quote: 3.2, coin: 0.00004 };
  const estimate = { receive: "1", minimum: "1", detail: "0.05 SUI and 1,000 JOEY" };
  const fees = curveFees(estimate, JOEY, each, "Paid by Blast", [])!;
  assert.deepEqual(fees.map(({ label, usd }) => [label, usd === null ? null : Number(usd.toFixed(6))]), [["Curve fee", 0.16], ["Curve fee", 0.04], ["Network fee", 0]]);
  assert.deepEqual(curveFees(estimate, JOEY, null, null, [])!.map(({ usd, said }) => [usd, said]), [[null, "0.05 SUI"], [null, "1,000 JOEY"], [null, "network fee"]], "no price: each is named");
  assert.equal(curveFees(null, JOEY, each, null, []), null);
});
