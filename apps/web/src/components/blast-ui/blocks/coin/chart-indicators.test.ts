import assert from "node:assert/strict";
import test from "node:test";
import { indicatorPanes, parseIndicators, toggleIndicator } from "./chart-indicators.ts";

test("a saved indicator list keeps known ids in the menu's order and drops the rest", () => {
  assert.deepEqual(parseIndicators("RSI,junk,MA"), ["MA", "RSI"]);
  assert.deepEqual(parseIndicators(""), []);
  assert.deepEqual(parseIndicators(null), []);
});

test("toggling an indicator keeps the order and counts the panes under the price", () => {
  const on = toggleIndicator(toggleIndicator([], "RSI", true), "BOLL", true);
  assert.deepEqual(on, ["BOLL", "RSI"]);
  assert.equal(indicatorPanes(on), 1);
  assert.equal(indicatorPanes(toggleIndicator(on, "MACD", true)), 2);
  assert.deepEqual(toggleIndicator(on, "RSI", false), ["BOLL"]);
});
