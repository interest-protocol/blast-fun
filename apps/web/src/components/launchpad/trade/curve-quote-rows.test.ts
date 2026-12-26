import assert from "node:assert/strict";
import test from "node:test";

import type { IndicativeEstimate } from "./curve-trade-rail-model.ts";
import { curveQuoteRows, curveRate } from "./curve-quote-rows.ts";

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

/** The rows only a curve trade has, as [label, value]. `bonded` is left out as in the Swap dialog, or null as on the coin page before its chart answers. */
function extras(direction: "buy" | "sell", estimate: IndicativeEstimate | null, bonded?: string | null) {
  const signers = { kinds: [], current: () => null, connect: async () => { throw new Error("not asked"); } };
  return curveQuoteRows({ estimate, asset: JOEY, direction, rate: null, slippageBps: 100n, signers, priceChanged: false, bonded }).extra!.map(({ label, value }) => [label, value]);
}

test("a curve buy has the same rows from the first digit to the amount that fills the curve", () => {
  const priced = { receive: "100 JOEY", minimum: "99 JOEY" };
  assert.deepEqual(extras("buy", null), [["Refund", null]], "nothing typed yet");
  assert.deepEqual(extras("buy", priced), [["Refund", "0 SUI"]]);
  assert.deepEqual(extras("buy", { ...priced, refund: "1.5 SUI" }), [["Refund", "1.5 SUI"]]);
  assert.deepEqual(extras("buy", priced, null), [["Bonded after buy", null], ["Refund", "0 SUI"]], "the coin page, before its chart answers");
  assert.deepEqual(extras("buy", priced, "42%"), [["Bonded after buy", "42%"], ["Refund", "0 SUI"]]);
});

test("a curve sell has as many rows as a buy, with or without an amount and on a coin that burns nothing", () => {
  const priced = { receive: "1 SUI", minimum: "0.99 SUI" };
  assert.deepEqual(extras("sell", null), [["Burned", null]]);
  assert.deepEqual(extras("sell", { ...priced, burn: "2 JOEY", burnRate: "2% of the sale, after fee" }), [["Burned", "2 JOEY"]], "the Swap dialog");
  assert.deepEqual(extras("sell", null, null), [["Burned", null], ["Burn rate", null]]);
  assert.deepEqual(extras("sell", { ...priced, burn: "2 JOEY", burnRate: "2% of the sale, after fee" }, null), [["Burned", "2 JOEY"], ["Burn rate", "2% of the sale, after fee"]]);
  assert.deepEqual(extras("sell", priced, null), [["Burned", "0 JOEY"], ["Burn rate", "None"]]);
});
