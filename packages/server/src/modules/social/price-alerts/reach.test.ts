import assert from "node:assert/strict";
import test from "node:test";

import { checkable, priceMarks, reachedAt, type AlertCandle, type WaitingLevel } from "./reach.ts";

const MINUTE = 60_000;
const candle = (minute: number, high: number, low = high, close = low): AlertCandle => ({ start: minute * MINUTE, ms: MINUTE, high, low, close });
/** Prices in atoms, both coins with nine decimals, and a million coins in circulation. */
const COIN = { scale: 1, circulating: 1_000_000 };
const level = (unit: WaitingLevel["unit"], direction: WaitingLevel["direction"], value: number, checkedMinute = 0): WaitingLevel =>
  ({ unit, direction, level: value, checkedMs: checkedMinute * MINUTE });

/** Long after the last candle and price of a test. */
const LATER = 120 * MINUTE;

test("a spike inside one candle reaches the level, in every unit and both directions", () => {
  const marks = priceMarks([candle(1, 2, 2), candle(2, 5, 1, 2), candle(3, 2)], [[0, 3]], LATER);
  assert.equal(reachedAt(level("price_quote", "above", 5), marks, COIN), 2 * MINUTE);
  assert.equal(reachedAt(level("price_usd", "above", 15), marks, COIN), 2 * MINUTE);
  assert.equal(reachedAt(level("market_cap_usd", "above", 15_000_000), marks, COIN), 2 * MINUTE);
  assert.equal(reachedAt(level("market_cap_usd", "below", 3_000_000), marks, COIN), 2 * MINUTE);
  assert.equal(reachedAt(level("price_quote", "above", 5.01), marks, COIN), null);
  assert.equal(reachedAt(level("price_quote", "below", 0.99), marks, COIN), null);
});

test("prices from before the last check do not count", () => {
  const marks = priceMarks([candle(1, 9, 2), candle(2, 2)], [], LATER);
  assert.equal(reachedAt(level("price_quote", "above", 9, 2), marks, COIN), null);
  assert.equal(reachedAt(level("price_quote", "above", 9, 1), marks, COIN), MINUTE);
});

test("a peak is never worth what the quote coin became later", () => {
  // The coin peaks at 5 with SUI at $1. SUI doubles at the very end of that minute, when the coin is back at 2.
  for (const doubles of [2 * MINUTE, 2 * MINUTE + 1, 8 * MINUTE]) {
    const marks = priceMarks([candle(1, 5, 2, 2), candle(9, 2)], [[0, 1], [doubles, 2]], LATER);
    assert.equal(reachedAt(level("price_usd", "above", 6), marks, COIN), null, `${doubles}`);
    assert.equal(reachedAt(level("price_usd", "above", 5), marks, COIN), MINUTE, `${doubles}`);
  }
});

test("when the quote coin moves inside a candle only a value the coin surely had counts", () => {
  // Nothing tells whether the coin was at 5 before or after SUI went from $1 to $2.
  const marks = priceMarks([candle(1, 5, 2, 2), candle(2, 2)], [[0, 1], [1.5 * MINUTE, 2]], LATER);
  assert.equal(reachedAt(level("price_usd", "above", 6), marks, COIN), null);
  assert.equal(reachedAt(level("price_usd", "above", 5), marks, COIN), MINUTE);
  assert.equal(reachedAt(level("price_usd", "below", 2), marks, COIN), null);
  // Its close after both is known, at the end of the candle.
  assert.equal(reachedAt(level("price_usd", "above", 4), priceMarks([candle(1, 2)], [[0, 1], [1.5 * MINUTE, 2]], LATER), COIN), 2 * MINUTE);
});

test("the quote coin alone can carry a quiet coin to a dollar level, never to one in the quote", () => {
  const marks = priceMarks([candle(1, 2)], [[0, 1], [30 * MINUTE, 3], [60 * MINUTE, 1]], LATER);
  assert.equal(reachedAt(level("price_usd", "above", 6, 10), marks, COIN), 30 * MINUTE);
  assert.equal(reachedAt(level("price_quote", "above", 6, 10), marks, COIN), null);
  // A price recorded after the trades were read waits for the next check.
  assert.equal(reachedAt(level("price_usd", "above", 6, 10), priceMarks([candle(1, 2)], [[0, 1], [30 * MINUTE, 3]], 29 * MINUTE), COIN), null);
});

test("a level at the very price counts despite rounding, and one just past it does not", () => {
  const marks = priceMarks([candle(1, 0.1)], [[0, 3]], LATER);
  assert.equal(reachedAt(level("price_usd", "above", 0.3), marks, COIN), MINUTE);
  assert.equal(reachedAt(level("price_usd", "below", 0.3), marks, COIN), MINUTE);
  const one = priceMarks([candle(1, 1)], [[0, 1]], LATER);
  assert.equal(reachedAt(level("price_usd", "above", 1.0000000005), one, COIN), null);
  assert.equal(reachedAt(level("price_usd", "below", 0.9999999995), one, COIN), null);
});

test("a dollar level needs dollars for the time it is checked over, and a market cap the coins in circulation", () => {
  const priced = priceMarks([candle(1, 1)], [[0, 1]], LATER);
  const unpriced = priceMarks([candle(1, 1), candle(5, 1)], [[4 * MINUTE, 1]], LATER);
  assert.equal(checkable({ unit: "price_usd", checkedMs: MINUTE }, unpriced, COIN), false);
  assert.equal(checkable({ unit: "price_usd", checkedMs: 4 * MINUTE }, unpriced, COIN), true);
  assert.equal(checkable({ unit: "price_quote", checkedMs: MINUTE }, unpriced, COIN), true);
  assert.equal(checkable({ unit: "market_cap_usd", checkedMs: MINUTE }, priced, { ...COIN, circulating: null }), false);
  assert.equal(checkable({ unit: "market_cap_usd", checkedMs: MINUTE }, priced, COIN), true);
});
