import assert from "node:assert/strict";
import test from "node:test";
import { indicatorNumber, indicatorPanes, indicatorParamsOf, onThePrice, parseIndicators, parseSettings, savedSettings, toggleIndicator, withIndicatorParams } from "./chart-indicators.ts";
import { parseChartStyle } from "./chart-styles.ts";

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

test("a viewer's own numbers survive a save, and the usual ones are not kept", () => {
  const own = withIndicatorParams(withIndicatorParams({}, "BOLL", [20, 2.5]), "RSI", [10]);
  assert.deepEqual(parseSettings(savedSettings(own)), own);
  assert.deepEqual(indicatorParamsOf("BOLL", own), [20, 2.5]);
  assert.deepEqual(indicatorParamsOf("MACD", own), [12, 26, 9]);
  assert.deepEqual(withIndicatorParams(own, "RSI", [14]), { BOLL: [20, 2.5] });
});

test("saved numbers the chart cannot draw are dropped", () => {
  assert.deepEqual(parseSettings("RSI:0,MA:7,BOLL:20:9,junk:1,EMA:9:21"), { EMA: [9, 21] });
  assert.deepEqual(parseSettings(null), {});
});

test("an indicator's length is a whole number of candles; a band's width goes in halves", () => {
  assert.equal(indicatorNumber("RSI", 0, "21"), 21);
  for (const text of ["", " ", "0", "-3", "2.5", "201", "abc"]) assert.equal(indicatorNumber("RSI", 0, text), null, text);
  assert.equal(indicatorNumber("BOLL", 1, "2.5"), 2.5);
  assert.equal(indicatorNumber("BOLL", 1, "2.3"), null);
});

test("an unknown chart style is candles", () => {
  assert.equal(parseChartStyle("heikin-ashi"), "heikin-ashi");
  assert.equal(parseChartStyle("line"), "line");
  assert.equal(parseChartStyle("renko"), "candles");
  assert.equal(parseChartStyle(null), "candles");
  assert.equal(parseChartStyle("renko", "heikin-ashi"), "heikin-ashi");
  assert.equal(parseChartStyle("candles", "heikin-ashi"), "candles");
});

test("a phone draws only the indicators that stand on the price", () => {
  assert.deepEqual(onThePrice(["MA", "BLAST_VWAP", "MACD", "RSI"]), ["MA", "BLAST_VWAP"]);
});
