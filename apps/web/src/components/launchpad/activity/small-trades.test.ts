import assert from "node:assert/strict";
import test from "node:test";
import { PRESALE_PAR_QUOTE_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { exactAtoms } from "@blast/core/web/exact-amount.ts";
import { executionUsd } from "../chart/last-trade-usd.ts";
import { dustQuoteUsd, isHomeTradeUnderDollar, isTradeUnderDollar } from "./small-trades.ts";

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

test("a stable with no recorded dollars is dust by the dollars its row shows, whatever its rate today", () => {
  for (const stable of PRESALE_PAR_QUOTE_TYPES) {
    const quoteUsd = dustQuoteUsd(stable, { quoteType: stable, rate: "0.8" }, "0.9");
    const paid = { quote: 1_100_000n, decimals: 6 };
    assert.equal(executionUsd(undefined, stable, exactAtoms(paid.quote, paid.decimals)), "1.1");
    assert.equal(isTradeUnderDollar({ ...paid, quoteUsd }), false);
    assert.equal(isTradeUnderDollar({ ...paid, quoteUsd, usd: "0.88" }), true);
  }
  assert.equal(dustQuoteUsd("0x2::sui::SUI", null, "3"), "3");
  assert.equal(dustQuoteUsd("0x2::sui::SUI", null), null);
});
