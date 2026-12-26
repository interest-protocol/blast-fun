import assert from "node:assert/strict";
import test from "node:test";
import { PRICE_MEDIAN_MIN_POINTS, priceMedian, type MedianPoint } from "./median.ts";

const DAY = 86_400_000;
const BUCKET = 300_000;

/**
 * A 24 h line in the shape the server really sends: it opens on the price at
 * the window's start and closes on the price now (`prices/history.ts`), with
 * the coin's own buckets in between. Tests that leave those two out test a
 * shape no caller ever sees — and that is what let a 3-hour pump pass the
 * coverage bar unnoticed.
 */
const served = (inner: readonly MedianPoint[], open: string, now = inner.at(-1)?.[1] ?? open): MedianPoint[] =>
  [[0, open] as MedianPoint, ...inner, [DAY, now] as MedianPoint];

/** `count` buckets at `price`, every five minutes from `fromMs`. */
const run = (count: number, price: string, fromMs: number): MedianPoint[] =>
  Array.from({ length: count }, (_, index) => [fromMs + index * BUCKET, price] as MedianPoint);

/** `prices` spread evenly across `span` of the day, oldest first. */
const spread = (prices: readonly string[], span = DAY): MedianPoint[] =>
  prices.map((price, index) => [Math.round((index * span) / Math.max(1, prices.length - 1)), price] as const);

test("a three-hour pump does not move the day's middle, however many times it prints", () => {
  // Quiet for 21 hours at $1, then every bucket for 3 hours at $2. By count that is 36 prices against
  // one and the middle would be $2; by time $1 stood for 21 of 24 hours.
  const pumped = served(run(36, "2", 21 * 3_600_000), "1");
  const median = priceMedian(pumped, DAY);
  assert.equal(median?.usd, "1");
  assert.equal(median?.coverage, 1, "the server's end points always span the window, so coverage alone proves nothing");
  assert.ok(pumped.filter(([, price]) => price === "2").length > 30, "the pump really is the bulk of the prices");

  // The same pump in the last hour, against a single old print, is still not the day.
  assert.equal(priceMedian(served(run(12, "2", 23 * 3_600_000), "1"), DAY)?.usd, "1");
});

test("a move that lasts most of the day is the day's middle", () => {
  // The mirror of the test above: $2 for 21 hours is the answer, so this resists a spike without
  // being blind to a real move.
  assert.equal(priceMedian(served(run(250, "2", 3_600_000), "1"), DAY)?.usd, "2");
});

test("the middle price ignores a spike that a mean would follow", () => {
  const points = served(run(11, "1", 3_600_000), "1", "10");
  assert.equal(priceMedian(points, DAY)?.usd, "1");
  const mean = points.reduce((sum, [, price]) => sum + Number(price), 0) / points.length;
  assert.ok(mean > 1.6, `a mean would have followed the spike (${mean})`);
});

test("weight falling exactly on half averages the two prices either side, exactly, with no float", () => {
  // Thirteen points, evenly spaced: twelve stretches, six at 0.1 and six at 0.2. The average is 0.15
  // and not 0.15000000000000002.
  const even = spread([...Array.from({ length: 6 }, () => "0.1"), ...Array.from({ length: 7 }, () => "0.2")]);
  assert.equal(priceMedian(even, DAY)?.usd, "0.15");
  assert.notEqual("0.15", String((0.1 + 0.2) / 2));
  // A tiny meme price keeps every place: no rounding to a scale it does not have.
  const tiny = spread([...Array.from({ length: 6 }, () => "0.00000000265"), ...Array.from({ length: 7 }, () => "0.00000000267")]);
  assert.equal(priceMedian(tiny, DAY)?.usd, "0.00000000266");
});

test("a stablecoin's middle is its price, and SUI's is the price it held", () => {
  for (const price of ["1", "0.9998", "1.77"]) {
    assert.equal(priceMedian(served(run(20, price, 3_600_000), price), DAY)?.usd, price);
  }
});

test("the answer does not depend on the order the points arrive in", () => {
  // Each price is weighed by the time to the next one, so the series is sorted by time before anything
  // is weighed rather than trusting the read's promise to send them oldest first.
  const falling = spread(["9", "8", "7", "6", "5", "4", "3", "2", "1", "0.5", "0.4", "0.3", "0.2"]);
  const scrambled = [falling[7]!, falling[0]!, falling[12]!, falling[3]!, falling[9]!, falling[1]!,
    falling[11]!, falling[5]!, falling[2]!, falling[8]!, falling[4]!, falling[10]!, falling[6]!];
  assert.equal(priceMedian(scrambled, DAY)?.usd, priceMedian(falling, DAY)?.usd);

  // And it is an order statistic over prices, not the price sitting in the middle of the series.
  assert.equal(priceMedian(falling, DAY)?.usd, "3.5");
  assert.notEqual(falling[6]![1], "3.5");
});

test("too few prices, or prices spanning too little of the window, give no middle at all", () => {
  assert.equal(priceMedian(spread(Array.from({ length: PRICE_MEDIAN_MIN_POINTS - 1 }, () => "1")), DAY), null);
  assert.ok(priceMedian(spread(Array.from({ length: PRICE_MEDIAN_MIN_POINTS }, () => "1")), DAY));
  // Without the server's end points — a window missing its opening or closing price — a cluster is rejected.
  assert.equal(priceMedian(run(50, "1", 0), DAY), null, "fifty prices inside four hours span too little");
  assert.ok(priceMedian(spread(Array.from({ length: 50 }, () => "1"), DAY / 2), DAY), "half the window clears it");
  assert.equal(priceMedian([], DAY), null);
  assert.equal(priceMedian(spread(Array.from({ length: 20 }, () => "1")), 0), null, "a window with no length covers nothing");
});

test("a price that is not a price is dropped before anything is counted or weighed", () => {
  const dirty = spread(["1", "1", "1", "1", "1", "1", "0", "-1", "", "x", "1.2.3", "NaN"]);
  assert.equal(priceMedian(dirty, DAY), null, "six real prices is under the bar, not a middle of six");
  const enough = spread([...Array.from({ length: PRICE_MEDIAN_MIN_POINTS + 1 }, () => "2"), "0", "oops"]);
  const median = priceMedian(enough, DAY);
  assert.equal(median?.usd, "2");
  assert.equal(median?.points, PRICE_MEDIAN_MIN_POINTS + 1, "only real prices are counted");
});

test("every point at one instant is no window at all", () => {
  assert.equal(priceMedian(Array.from({ length: 20 }, () => [5, "1"] as MedianPoint), DAY), null);
});
