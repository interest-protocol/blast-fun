import assert from "node:assert/strict";
import test from "node:test";
import { exactDecimal } from "@blast/core/lib/exact-amount.ts";
import { balanceFigure, gainOver, numberDecimal, readablePrice, readableUsd, readableUsdPrice, readableUsdWhole, subscriptZeros, tickerAmount } from "./market-format";

test("dollar totals keep cents under a dollar and read in cents under one (<$0.01 under half a cent), never a price's subscript or $0", () => {
  assert.equal(readableUsd("0.36"), "$0.36");
  assert.equal(readableUsd("0.54"), "$0.54");
  assert.equal(readableUsd("0"), "$0");
  // A day's volume of one dust trade is a total, not a price.
  assert.equal(readableUsd("0.00000527"), "<$0.01");
  assert.equal(readableUsd("0.000000000537"), "<$0.01");
  assert.equal(readableUsd("0.0049"), "<$0.01");
  // From half a cent, cents round up to one, as Home's volumes read.
  assert.equal(readableUsd("0.005"), "$0.01");
  assert.equal(readableUsd("0.009"), "$0.01");
  assert.equal(readableUsd("0.01"), "$0.01");
  // The launchpad coin header's FDV and volumes read as Home's.
  assert.equal(readableUsd("1070.151"), "$1.1K");
  assert.equal(readableUsd("1234.56"), "$1.2K");
  assert.equal(readableUsd("12.34"), "$12.34");
  // Cents keep both places; a whole amount has none.
  for (const [raw, shown] of [["101.4", "$101.40"], ["101.399", "$101.40"], ["0.3", "$0.30"], ["5", "$5"], ["5.00", "$5"], ["4.999", "$5"], ["999.96", "$999.96"], ["0.0125", "$0.0125"], ["4630000", "$4.63M"], ["1500", "$1.5K"]] as const) {
    assert.equal(readableUsd(raw), shown);
  }
  // Billions take a B, as the boards write them (Main board: `$1.84B`), never `$1840M`.
  assert.equal(readableUsd("1840000000"), "$1.84B");
  assert.equal(readableUsd("48200000"), "$48.2M");
  assert.equal(readableUsd("0.0000812"), "<$0.01");
});

test("unit prices in dollars keep the subscript form and exact digits", () => {
  assert.equal(readableUsdPrice("0.0000812"), "$0.0₄812");
  assert.equal(readableUsdPrice("0.36"), "$0.36");
  assert.equal(readableUsdPrice("1234.56"), "$1,234.56");
  assert.equal(readableUsdPrice("unknown"), "—");
});

test("compact prices retain leading-zero count and significant digits without floating-point conversion", () => {
  assert.equal(readablePrice("0.00000000000000000012345"), "0.0₁₈123");
  assert.equal(readablePrice("0.0000000009999"), "0.0₈1");
  // The boards' subscript starts at four leading zeros: `$0.0₄812`; three stay plain.
  assert.equal(readablePrice("0.0000812"), "0.0₄812");
  assert.equal(readablePrice("0.000088098231292"), "0.0₄881");
  assert.equal(readablePrice("0.000556"), "0.000556");
  assert.equal(readablePrice("0.36"), "0.36");
  assert.equal(
    readablePrice("9007199254740993.12"),
    "9,007,199,254,740,993.12",
  );
  assert.equal(readablePrice("unknown"), "—");
});

test("tiny decimals share one subscript form and never print in exponent form", () => {
  assert.equal(subscriptZeros("0.00000000182"), "0.0₈182");
  assert.equal(subscriptZeros("0.0000123"), "0.0₄123");
  assert.equal(subscriptZeros("0.000123"), "0.000123");
  assert.equal(subscriptZeros("12.5"), "12.5");
  assert.equal(subscriptZeros("0." + "0".repeat(18) + "123"), "0.0₁₈123");
  for (const [value, expected] of [
    [1.2e-7, "0.00000012"], [6e-11, "0.00000000006"], [0.000182, "0.000182"],
    [42, "42"], [1.5, "1.5"], [1e21, "1000000000000000000000"], [-2.5e-7, "-0.00000025"], [0, "0"],
  ] as const) {
    assert.equal(numberDecimal(value), expected);
    assert.doesNotMatch(numberDecimal(value), /e/);
  }
});

test("a headline market cap reads in whole dollars from $10 to $1K and never rounds up to the milestone", () => {
  assert.equal(readableUsdWhole("457.97"), "$458", "the cents add no signal beside $1.3K");
  assert.equal(readableUsdWhole("36.87"), "$37");
  assert.equal(readableUsdWhole("999.6"), "$999", "not $1,000: a short form never rounds up to a milestone");
  assert.equal(readableUsdWhole("4.64"), "$4.64", "under $10 the cents still tell coins apart");
  assert.equal(readableUsdWhole("1300"), "$1.3K");
  assert.equal(readableUsdWhole("0.004"), "<$0.01");
});

test("a balance never reads as more than the wallet holds", () => {
  const shown = ["1614.287", "24894.99", "1239999.9", "0.29876", "0"].map((held) => {
    const [whole, rest = ""] = held.split(".");
    return balanceFigure(BigInt(whole! + rest.padEnd(9, "0")), 9);
  });
  assert.deepEqual(shown, ["1,614.28", "24,894", "1.23M", "0.298", "0"]);
});

test("a large phone ticker leaves room for the symbol without abbreviating trade descriptions or tiny amounts", () => {
  assert.equal(tickerAmount(9_999_999_999.5, "USDC", "compact"), "10B USDC");
  assert.equal(tickerAmount(9_999_999_999.5, "USDC", "detail"), "9,999,999,999.5 USDC");
  assert.equal(tickerAmount(1_234_567, "SUI", "compact"), "1.23M SUI");
  assert.equal(tickerAmount(1_234_567, "SUI"), "1,234,567 SUI");
  assert.equal(tickerAmount(0.000000001, "SUI", "compact"), "0.000000001 SUI");
});

test("a very large gain is cut to its size, so it fits a phone row", () => {
  for (const [value, pct] of [["1.123", "+12.3%"], ["100.99", "+9,999%"], ["101", "+10K%"], ["129.99", "+12K%"], ["12001", "+1.2M%"], ["812884.8", "+81M%"], ["99999999", "+9.9B%"]] as const) {
    assert.equal(gainOver(exactDecimal(value)!, exactDecimal("1")!)?.pct, pct);
  }
});
