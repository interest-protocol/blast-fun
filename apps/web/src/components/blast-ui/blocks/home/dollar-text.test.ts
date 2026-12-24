import assert from "node:assert/strict";
import test from "node:test";

import { boxText, capNumber, exactRangeText, rangeInputText } from "./dollar-text.ts";

import { boundedStep } from "./money-range.ts";

test("range fields preserve exact bounds and distinguish clear, invalid and grouped input", () => {
  for (const amount of [0, 1000, 12499, 12501, 123456789]) {
    assert.equal(capNumber(exactRangeText(amount)), amount);
  }
  assert.equal(exactRangeText(123456789), "123456789");
  assert.equal(rangeInputText("$12,500"), "12500");
  assert.equal(rangeInputText("1.5M"), "1.5M");
  assert.equal(rangeInputText(""), "");
  for (const input of ["$", ".", "cats", "12,50", "1e9", "-500"]) assert.equal(rangeInputText(input), null);
  assert.equal(boundedStep("min", 12500, 12499), 12499);
  assert.equal(boundedStep("max", 12500, 12501), 12501);
  assert.equal(boundedStep("max", 12500, 12499), 12500);
});

test("a market cap box takes text on its way to a bound and refuses the rest", () => {
  for (const text of ["", "1", "1.", ".5", "10004", "1.5M", "1.K", "1000001K"]) assert.equal(boxText(text), text);
  assert.equal(boxText("$12,500"), "12500");
  assert.equal(boxText("１０Ｋ"), "10K", "full-width digits from an IME read as digits");
  for (const text of ["1K4", "1..5", "KM", "K", "1.2345678"]) assert.equal(boxText(text), null, text);
  assert.equal(boxText("①"), "", "only full-width ASCII is read as ASCII");
});

test("a paste longer than the box becomes its box text when that says it exactly, and is refused when not", () => {
  assert.equal(boxText("$1,000,000.00", true), "1M");
  assert.equal(boxText("1000000000", true), "1B");
  assert.equal(boxText("$1,000,000.49", true), null, "cents the box would round away are refused");
  assert.equal(boxText("100.000001", true), null, "a millionth of a dollar is still part of a dollar");
  assert.equal(boxText("4103.430B", true), "4103.43B", "a decimal that is whole dollars reads exactly, with no float noise");
  assert.equal(boxText("9999999000000001", true), null, "past what a number holds exactly is refused, not rounded");
  assert.equal(boxText("10000012K", true), null, "a paste the box cannot say exactly is refused, not rounded to 10B");
  // Typing past the box is refused even when the amount has a short text: the box never rewrites a keystroke.
  assert.equal(boxText("100000000"), null);
  assert.equal(boxText("100000000", true), "100M");
  assert.equal(boxText("1234567890123", true), null, "13 digits do not read");
  assert.equal(boxText("1K4K4K4K4", true), null);
});

test("a paste that is not an amount is refused, never stripped into another one", () => {
  for (const text of ["1e9", "5e12", "-500000000", "1,5", "100 bananas", "1 bitcoin", "$1,00,000", "1KM", "1000,000", "1,0000", "12\t345", "1\n000", "US$5", "$", "K", ".", "$.", "5\tK", "5\nK", "$\t5"]) {
    assert.equal(boxText(text, true), null, text);
  }
  assert.equal(boxText("$12,500", true), "12500");
  assert.equal(boxText(" 1 000 000 ", true), "1000000");
  assert.equal(boxText("$1 000 000.00", true), "1M");
  assert.equal(boxText("$2.5M", true), "2.5M");
  assert.equal(boxText("１０Ｋ", true), "10K");
  assert.equal(boxText("$ 1.5 M\n", true), "1.5M");
  assert.equal(boxText("1.5m", true), "1.5m");
  assert.equal(boxText("1\u00A0000\u202F000", true), "1000000", "no-break and narrow no-break spaces group thousands");
  assert.equal(boxText("+500", true), "500");
  assert.equal(boxText("1,000,", true), "1000", "a trailing comma from a sentence");
  assert.equal(boxText("000001000000", true), "1M", "leading zeros read");
});

test("a long refused paste is refused at once, not after the check backtracks", () => {
  const started = performance.now();
  assert.equal(boxText(`${" ".repeat(5000)}x`, true), null);
  assert.equal(boxText(`$${"\t".repeat(5000)}.`.padEnd(10_000, " ") + "q", true), null);
  assert.ok(performance.now() - started < 2000, "linear in the paste's length (under a millisecond here; the old check took minutes)");
});
