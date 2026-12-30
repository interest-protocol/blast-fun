import assert from "node:assert/strict";
import test from "node:test";

import { checkable, priceMarks, reachedAt, type AlertCandle, type WaitingLevel } from "./reach.ts";

const MINUTE = 60_000;
const candle = (minute: number, high: number, low = high, close = low): AlertCandle => ({ start: minute * MINUTE, ms: MINUTE, high, low, close });
/** Prices in atoms, both coins with nine decimals, and a million coins in circulation. */
const COIN = { scale: 1, circulating: 1_000_000 };
const level = (unit: WaitingLevel["unit"], direction: WaitingLevel["direction"], value: number, checkedMinute = 0): WaitingLevel =>
  ({ unit, direction, level: value, checkedMs: checkedMinute * MINUTE });

test("a spike inside one candle reaches the level, in every unit and both directions", () => {
  const marks = priceMarks([candle(1, 2, 2), candle(2, 5, 1, 2), candle(3, 2)], [[0, 3]]);
  assert.equal(reachedAt(level("price_quote", "above", 5), marks, COIN), 2 * MINUTE);
  assert.equal(reachedAt(level("price_usd", "above", 15), marks, COIN), 2 * MINUTE);
  assert.equal(reachedAt(level("market_cap_usd", "above", 15_000_000), marks, COIN), 2 * MINUTE);
  assert.equal(reachedAt(level("market_cap_usd", "below", 3_000_000), marks, COIN), 2 * MINUTE);
  assert.equal(reachedAt(level("price_quote", "above", 5.01), marks, COIN), null);
  assert.equal(reachedAt(level("price_quote", "below", 0.99), marks, COIN), null);
});

test("prices from before the last check do not count", () => {
  const marks = priceMarks([candle(1, 9), candle(2, 2)], []);
  assert.equal(reachedAt(level("price_quote", "above", 9, 2), marks, COIN), null);
  assert.equal(reachedAt(level("price_quote", "above", 9, 1), marks, COIN), MINUTE);
});

test("each candle is worth what the quote coin was at its own time", () => {
  // The coin peaks at 5 while SUI is at $1, and SUI doubles only once it is back at 2.
  const marks = priceMarks([candle(1, 5, 2, 2), candle(8, 2)], [[0, 1], [7 * MINUTE, 2]]);
  assert.equal(reachedAt(level("price_usd", "above", 6), marks, COIN), null);
  assert.equal(reachedAt(level("price_usd", "above", 5), marks, COIN), MINUTE);
});

test("the quote coin alone can carry a quiet coin to a dollar level, never to one in the quote", () => {
  const marks = priceMarks([candle(1, 2)], [[0, 1], [30 * MINUTE, 3], [60 * MINUTE, 1]]);
  assert.equal(reachedAt(level("price_usd", "above", 6, 10), marks, COIN), 30 * MINUTE);
  assert.equal(reachedAt(level("price_quote", "above", 6, 10), marks, COIN), null);
});

test("a level at the very price counts despite rounding", () => {
  const marks = priceMarks([candle(1, 0.1)], [[0, 3]]);
  assert.equal(reachedAt(level("price_usd", "above", 0.3), marks, COIN), MINUTE);
  assert.equal(reachedAt(level("price_usd", "below", 0.3), marks, COIN), MINUTE);
});

test("a dollar level needs dollars, and a market cap the coins in circulation", () => {
  const priced = priceMarks([candle(1, 1)], [[0, 1]]);
  const unpriced = priceMarks([candle(1, 1)], []);
  assert.equal(checkable({ unit: "price_usd" }, unpriced, COIN), false);
  assert.equal(checkable({ unit: "price_quote" }, unpriced, COIN), true);
  assert.equal(checkable({ unit: "market_cap_usd" }, priced, { ...COIN, circulating: null }), false);
  assert.equal(checkable({ unit: "market_cap_usd" }, priced, COIN), true);
});
