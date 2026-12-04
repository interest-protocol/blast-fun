import assert from "node:assert/strict";
import test from "node:test";

import { boxText } from "./dollar-text.ts";

test("a market cap box takes text on its way to a bound and refuses the rest", () => {
  for (const text of ["", "1", "1.", ".5", "10004", "1.5M", "1.K", "1000001K"]) assert.equal(boxText(text), text);
  assert.equal(boxText("$12,500"), "12500");
  assert.equal(boxText("１０Ｋ"), "10K", "full-width digits from an IME read as digits");
  for (const text of ["1K4", "1..5", "KM", "K", "1.2345678"]) assert.equal(boxText(text), null, text);
  assert.equal(boxText("①"), "", "only full-width ASCII is read as ASCII");
});

test("a paste longer than the box becomes its box text when that says it exactly, and is refused when not", () => {
  assert.equal(boxText("$1,000,000.00"), "1M");
  assert.equal(boxText("1000000000"), "1B");
  assert.equal(boxText("10000012K"), null, "a ninth character the box cannot say exactly is refused, not rounded to 10B");
  // A ninth typed character is refused even when its amount has a short text: the box never rewrites a keystroke.
  assert.equal(boxText("100000000", "10000000"), null);
  assert.equal(boxText("100000000", ""), "100M");
  assert.equal(boxText("1234567890123"), null, "13 digits do not read");
  assert.equal(boxText("1K4K4K4K4"), null);
});
