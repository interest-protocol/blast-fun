import assert from "node:assert/strict";
import test from "node:test";
import { PRESALE_PAR_QUOTE_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { dustQuoteUsd, isHomeTradeUnderDollar } from "./small-trades.ts";

const [USDC, ...OTHER_STABLES] = PRESALE_PAR_QUOTE_TYPES;
const quote = (quote_type: string, usd: string | null) => ({
  quote_type, quote_symbol: "USD", quote_decimals: 6, atoms: "1100000", usd: usd ?? "0.00", usd_complete: usd !== null,
}) as Parameters<typeof isHomeTradeUnderDollar>[0];

test("USDC is dust by its amount; another stable by its recorded dollars, and by its amount without any", () => {
  assert.ok(OTHER_STABLES.length > 1);
  assert.equal(isHomeTradeUnderDollar(quote(USDC!, "0.99")), false);
  for (const stable of OTHER_STABLES) {
    assert.equal(isHomeTradeUnderDollar(quote(stable, "0.88")), true, "1.10 of it was worth $0.88");
    assert.equal(isHomeTradeUnderDollar(quote(stable, null)), false);
    assert.equal(isHomeTradeUnderDollar({ ...quote(stable, null)!, atoms: "900000" }), true);
  }
  assert.equal(isHomeTradeUnderDollar({ ...quote("0x2::sui::SUI", null)!, atoms: "1" }), false, "an unknown size is never dust");
});

test("a stable's own rate prices its dust before par", () => {
  for (const stable of OTHER_STABLES) {
    assert.equal(dustQuoteUsd(stable, { quoteType: stable, rate: "0.8" }), "0.8");
    assert.equal(dustQuoteUsd(stable, null, "0.9"), "0.9");
    assert.equal(dustQuoteUsd(stable, null), "1");
  }
  assert.equal(dustQuoteUsd(USDC!, { quoteType: USDC!, rate: "0.8" }), "1");
  assert.equal(dustQuoteUsd("0x2::sui::SUI", null), null);
});
