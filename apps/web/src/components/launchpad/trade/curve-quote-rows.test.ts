import assert from "node:assert/strict";
import test from "node:test";

import { curveRate } from "./curve-quote-rows.ts";

const SUI = { coinType: "0x2::sui::SUI", decimals: 9, symbol: "SUI", iconUrl: null };
const JOEY = { symbol: "JOEY", decimals: 6, quote: SUI };

test("the rate counts what a buy spent, not what it gets back", () => {
  assert.equal(curveRate("10", JOEY, JOEY, "buy", 1_000_000_000n), "1 SUI = 100 JOEY");
  assert.equal(curveRate("1,010", JOEY, JOEY, "buy", 1_000_000_000n, "1,000 SUI"), "1 SUI = 100 JOEY", "the last buy on a curve");
  const usdc = { ...JOEY, quote: { ...SUI, symbol: "USDC", decimals: 6 } };
  assert.equal(curveRate("10", usdc, JOEY, "buy", 1_000_000_000n, "1 SUI"), null, "a refund in another coin than the payment");
});
