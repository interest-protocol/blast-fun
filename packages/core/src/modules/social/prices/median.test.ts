import assert from "node:assert/strict";
import test from "node:test";
import { PRICE_MEDIAN_MIN_POINTS, priceMedian, type MedianPoint } from "./median.ts";

const DAY = 86_400_000;

/** `n` prices spread evenly across `span` of the day, oldest first. */
const spread = (prices: readonly string[], span = DAY): MedianPoint[] =>
  prices.map((price, index) => [Math.round((index * span) / Math.max(1, prices.length - 1)), price] as const);

/** A day of one price, enough of them to clear the bars. */
const flat = (price: string, count = PRICE_MEDIAN_MIN_POINTS) => spread(Array.from({ length: count }, () => price));

test("the middle price ignores a spike that a mean would follow", () => {
  // Eleven prices at a dollar and one print at ten dollars: the mean is $1.75, the middle is $1.
  const points = spread([...Array.from({ length: 11 }, () => "1"), "10"]);
  const median = priceMedian(points, DAY);
  assert.equal(median?.usd, "1");
  const mean = points.reduce((sum, [, price]) => sum + Number(price), 0) / points.length;
  assert.ok(mean > 1.7, `a mean would have followed the spike (${mean})`);
});

test("an even count averages the two middle prices, exactly, with no float", () => {
  // 0.1 and 0.2 are the two middle prices; their average is 0.15 and not 0.15000000000000002.
  const points = spread(["0.05", "0.05", "0.05", "0.05", "0.05", "0.1", "0.2", "0.3", "0.3", "0.3", "0.3", "0.3"]);
  assert.equal(priceMedian(points, DAY)?.usd, "0.15");
  assert.notEqual("0.15", String((0.1 + 0.2) / 2));
  // A tiny meme price keeps every place: no rounding to a scale it does not have.
  const tiny = spread(["0.00000000265", "0.00000000265", "0.00000000265", "0.00000000265", "0.00000000265", "0.00000000265",
    "0.00000000267", "0.00000000267", "0.00000000267", "0.00000000267", "0.00000000267", "0.00000000267"]);
  assert.equal(priceMedian(tiny, DAY)?.usd, "0.00000000266");
});

test("a stablecoin's middle is its price, and SUI's is the price it held", () => {
  assert.equal(priceMedian(flat("1"), DAY)?.usd, "1");
  assert.equal(priceMedian(flat("0.9998"), DAY)?.usd, "0.9998");
  assert.equal(priceMedian(flat("1.77"), DAY)?.usd, "1.77");
});

test("prices are ordered by price, never by the time they arrived", () => {
  // Oldest-first by time, descending by price: the middle must not be the middle of the series.
  const falling = spread(["9", "8", "7", "6", "5", "4", "3", "2", "1", "0.5", "0.4", "0.3"]);
  assert.equal(priceMedian(falling, DAY)?.usd, "3.5");
  const rising = spread([...falling].reverse().map(([, price]) => price));
  assert.equal(priceMedian(rising, DAY)?.usd, "3.5");
});

test("too few prices, or prices covering too little of the day, give no middle at all", () => {
  // A coin that printed eleven times all day is one short of the bar.
  assert.equal(priceMedian(spread(Array.from({ length: PRICE_MEDIAN_MIN_POINTS - 1 }, () => "1")), DAY), null);
  assert.ok(priceMedian(spread(Array.from({ length: PRICE_MEDIAN_MIN_POINTS }, () => "1")), DAY));
  // Fifty prices inside three hours: a three-hour spike would be the whole sample.
  const clustered = spread(Array.from({ length: 50 }, () => "1"), 3 * 3_600_000);
  assert.equal(priceMedian(clustered, DAY), null);
  // Exactly half the day covered clears it.
  assert.ok(priceMedian(spread(Array.from({ length: 50 }, () => "1"), DAY / 2), DAY));
  assert.equal(priceMedian([], DAY), null);
});

test("a price that is not a price is dropped before anything is counted", () => {
  // Zero, negative and malformed prices are not prices; dropping them can take the count under the bar.
  const dirty = spread(["1", "1", "1", "1", "1", "1", "0", "-1", "", "x", "1.2.3", "NaN"]);
  assert.equal(priceMedian(dirty, DAY), null, "six real prices is under the bar, not a middle of six");
  const enough = spread([...Array.from({ length: PRICE_MEDIAN_MIN_POINTS }, () => "2"), "0", "oops"]);
  const median = priceMedian(enough, DAY);
  assert.equal(median?.usd, "2");
  assert.equal(median?.points, PRICE_MEDIAN_MIN_POINTS, "only real prices are counted");
});

test("coverage reports the share of the window the prices span", () => {
  assert.equal(priceMedian(flat("1", 50), DAY)?.coverage, 1);
  assert.equal(priceMedian(spread(Array.from({ length: 50 }, () => "1"), DAY / 2), DAY)?.coverage, 0.5);
  assert.equal(priceMedian(flat("1", 50), 0), null, "a window with no length covers nothing");
});
