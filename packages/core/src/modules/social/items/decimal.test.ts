import assert from "node:assert/strict";
import test from "node:test";

import { compareDecimal, toUsd, wholeNumberAt } from "./decimal.ts";

test("USD rounding preserves signed ties, carries and digits beyond Decimal's arithmetic precision", () => {
  for (const [value, expected] of [
    ["0", "0.00"], ["00017.5", "17.50"], ["1.005", "1.01"], ["-1.005", "-1.01"],
    ["0.0049", "0.00"], ["-0.0049", "0.00"], ["-0.005", "-0.01"], ["-0", "0.00"],
    ["99.995", "100.00"], ["-99.995", "-100.00"],
    ["123456789012345678901234567890.125", "123456789012345678901234567890.13"],
  ]) assert.equal(toUsd(value), expected, value);
});

test("decimal thresholds compare all digits, including negative amounts and unequal scales", () => {
  assert.equal(compareDecimal("1000", "1000.000"), 0);
  assert.equal(compareDecimal("-0", "0.00"), 0);
  assert.equal(compareDecimal("-0.001", "0"), -1);
  assert.equal(compareDecimal("-2", "-2.001"), 1);
  assert.equal(compareDecimal("123456789012345678901234567890.5", "123456789012345678901234567890.49"), 1);
  assert.equal(compareDecimal("0.000000000000000000000000000001", "0"), 1);
});

test("SQL decimal grammar rejects exponents, non-finite values and alternate number syntax", () => {
  for (const value of ["", "1e3", "NaN", "Infinity", ".5", "1.", "+1", " 1", "0xff", "1_000"]) {
    assert.throws(() => toUsd(value), /Not a decimal/);
    assert.throws(() => compareDecimal(value, "1"), /Not a decimal/);
    assert.throws(() => compareDecimal("1", value), /Not a decimal/);
  }
});

test("a decimal scaled to a whole number reads exactly, and one with a fraction left or past a safe integer does not", () => {
  assert.equal(wholeNumberAt("4103.430", 9), 4103430000000);
  assert.equal(wholeNumberAt("0.5", 3), 500);
  assert.equal(wholeNumberAt("1000000.00", 0), 1000000);
  assert.equal(wholeNumberAt("100.000001", 0), null);
  assert.equal(wholeNumberAt("1.0000001", 6), null);
  assert.equal(wholeNumberAt("9007199254740991", 0), Number.MAX_SAFE_INTEGER);
  assert.equal(wholeNumberAt("9007199254740992", 0), null);
  // Past Decimal's 20 significant digits: a fraction left is still refused at every scale, and a whole value still reads.
  for (const places of [0, 2, 3, 6, 9]) assert.equal(wholeNumberAt("100.00000000000000000001", places), null, `places ${places}`);
  assert.equal(wholeNumberAt("1234.567890000000000000000000", 9), 1234567890000);
  for (const places of [-1, 1.5, Number.NaN]) assert.throws(() => wholeNumberAt("10", places), TypeError);
});
