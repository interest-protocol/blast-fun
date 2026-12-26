import assert from "node:assert/strict";
import test from "node:test";
import { contextImproves } from "./chart-context.ts";

const HOUR = 3_600_000;
const NOW = 1_795_478_400_000;
const bounded = { range: "24h", interval: "15m" } as const;
const all = { range: "all", interval: "15m" } as const;
const current = [NOW - HOUR, NOW - HOUR / 2];
const older = [NOW - 30 * HOUR, NOW - 28 * HOUR];

test("quiet range widening exposes older real activity while preserving current trades", () => {
  assert.equal(contextImproves([...older, ...current], all, current, bounded, NOW), true);
  assert.equal(contextImproves(older, all, [], bounded, NOW), true);
});

test("duplicates, the same range and coarser single candles do not manufacture context", () => {
  assert.equal(contextImproves([...current, ...current], all, current, bounded, NOW), false);
  assert.equal(contextImproves([current[0]!], { range: "all", interval: "1w" }, current, bounded, NOW), false);
  assert.equal(contextImproves(current, all, current, all, NOW), false);
});

test("widening cannot discard a current candle or replace a view with no data", () => {
  assert.equal(contextImproves([...older, current[1]!], all, current, bounded, NOW), false);
  assert.equal(contextImproves([], all, current, bounded, NOW), false);
});

test("widening compares current trades on the same interval grid", () => {
  const start = Math.floor(NOW / 900_000) * 900_000 - HOUR;
  const fine = { range: "6h", interval: "5m" } as const;
  assert.equal(contextImproves([NOW - 30 * HOUR, start], all, [start, start + 300_000], fine, NOW), true);
  assert.equal(contextImproves([start], all, [start, start + 300_000], fine, NOW), false);
});

test("a finer history must reveal new activity and preserve both ends of a sparse move", () => {
  const fine = { range: "all", interval: "1m" } as const;
  const last = 90 * 24 * HOUR;
  assert.equal(contextImproves([0, 60_000, last], fine, [0, last], all, NOW), true);
  assert.equal(contextImproves([0, 60_000, 120_000], fine, [0, last], all, NOW), false);
  assert.equal(contextImproves([0, last], fine, [0, last], all, NOW), false);
});
