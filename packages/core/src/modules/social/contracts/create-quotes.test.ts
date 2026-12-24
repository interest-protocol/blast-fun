import assert from "node:assert/strict";
import test from "node:test";

import { listedType } from "../../../../test/fixtures/modules/social/listed-coins.ts";
import { catalogQuoteTypes, createQuoteOf, createQuotes, createQuoteTypes, parQuoteTypes, presaleQuotes } from "./create.ts";

test("a creator can raise in every coin with a raise number, in that order", () => {
  assert.deepEqual(createQuotes().map((quote) => quote.symbol), ["SUI", "USDC", "BUCK", "BROOK", "vaultBTC", "TEST_SUI", "LEAF", "CENT", "OLDIE", "SOLO"]);
  assert.deepEqual([...createQuoteTypes()], createQuotes().map((quote) => quote.quote_type));
  assert.equal(createQuoteOf(listedType("HARBOR")), null, "a listed coin without a raise number is no pay coin");
});

test("older clients are only offered the coins numbered below seven", () => {
  assert.deepEqual(presaleQuotes().map((quote) => quote.symbol), ["SUI", "USDC", "BUCK", "BROOK", "vaultBTC", "TEST_SUI"]);
  assert.deepEqual(catalogQuoteTypes(), ["LEAF", "CENT", "OLDIE", "SOLO"].map(listedType));
});

test("the picker says what a target reads in", () => {
  const note = (symbol: string) => createQuoteOf(listedType(symbol))?.note;
  assert.deepEqual(["USDC", "BUCK", "CENT", "TEST_SUI"].map(note), ["Target and prices in dollars", "Target and prices in BUCK", "Target and prices in CENT", "Fake coins for testing"]);
});

test("a quote is found by a type written without its leading zeros, and keeps its decimals", () => {
  assert.deepEqual(createQuoteOf(listedType("CENT").replace(/^0x0+/, "0x")), {
    quote_type: listedType("CENT"), symbol: "CENT", decimals: 2, name: "Cent", note: "Target and prices in CENT",
  });
  assert.equal(createQuoteOf(listedType("CENT").toLowerCase()), null, "a type is case-sensitive");
});

test("only dollar coins count as one dollar", () => {
  assert.deepEqual(parQuoteTypes(), ["USDC", "BUCK", "suiTETHER"].map(listedType));
});
