import assert from "node:assert/strict";
import test from "node:test";

import { fromLog, fromPercent, logPlace, logTicks, parsePriceScale, percentText, percentTicks, scaledRange, toLog, toPercent } from "./price-scale.ts";

const span = (from: number, to: number) => ({ from, to });
const near = (one: number, other: number) => assert.ok(Math.abs(one - other) <= Math.abs(other) * 1e-9 + 1e-12, `${one} is ${other}`);

test("a log axis gives each doubling the same height, under a dollar too", () => {
  for (const low of [4_000_000, 0.0000021]) {
    const { realFrom, realRange } = scaledRange(span(low, low * 4), "log", 0, 0);
    near((toLog(low * 2) - realFrom) / realRange, .5);
    near(fromLog(realFrom + realRange / 2), low * 2);
  }
});

test("a percent axis reads the change since its base and keeps each price's place", () => {
  const range = scaledRange(span(80, 120), "percent", 100, 80);
  assert.deepEqual([range.displayFrom, range.displayTo], [-20, 20]);
  near(toPercent(110, range), 10);
  near(fromPercent(-5, range), 95);
  // The library adds the margins to the percents and asks for their prices: the same share of the axis.
  near(fromPercent(range.realTo + range.realRange * .1, range), 124);
});

test("a plain axis is its prices, whatever scale its range came from", () => {
  const log = scaledRange(span(1, 2), "log", 0, 1);
  assert.deepEqual(scaledRange(log, "plain", 0, 1), { from: 1, to: 2, range: 1, realFrom: 1, realTo: 2, realRange: 1, displayFrom: 1, displayTo: 2, displayRange: 1 });
});

test("a log axis never reaches zero: it ends at the lowest price in view", () => {
  assert.equal(scaledRange(span(-1, 2), "log", 0, .5).from, .5);
  assert.equal(scaledRange(span(0, 10), "log", 0, 0).from, 1);
});

test("a tall log axis has round numbers from its foot to its top, none closer than their room", () => {
  const range = scaledRange(span(70_000, 14_000_000), "log", 0, 0);
  const ticks = logTicks(range, 400, [], String);
  const values = ticks.map(({ value }) => value);
  for (const power of [100_000, 1_000_000, 10_000_000]) assert.ok(values.includes(power), `${power} in ${values}`);
  assert.deepEqual(values, [...values].sort((a, b) => Number(a) - Number(b)));
  assert.ok(ticks.slice(1).every(({ coord }, index) => ticks[index]!.coord - coord >= 40));
  assert.equal(ticks.at(-1)!.coord, logPlace(range, 400)(Number(values.at(-1))));
  const even = [{ coord: 1, value: 1, text: "1" }];
  assert.equal(logTicks(scaledRange(span(90, 110), "log", 0, 0), 400, even, String), even);
});

test("percents have their sign and the decimals their step needs", () => {
  assert.deepEqual([0, 0.001, 12.5, -0.4, 12_340, 1_234_000].map(value => percentText(value)), ["0%", "0%", "+12.5%", "\u22120.4%", "+12,340%", "+1.234M%"]);
  const range = scaledRange(span(99.99, 100.01), "percent", 100, 99.99);
  const ticks = percentTicks([-.005, 0, .005, .01].map((value, coord) => ({ coord, value: String(value), text: "" })), range);
  assert.deepEqual(ticks.map(({ text }) => text), ["\u22120.005%", "0%", "+0.005%", "+0.01%"]);
  near(Number(ticks[3]!.value), 100.01);
});

test("a saved scale is one of the three", () => {
  assert.deepEqual(["log", "percent", "", null, "x"].map(parsePriceScale), ["log", "percent", "plain", "plain", "plain"]);
});
