import assert from "node:assert/strict";
import test from "node:test";
import { contextCount, contextInterval, contextImproves, contextProbeInterval } from "./chart-context.ts";

const HOUR = 3_600_000;
const NOW = 1_795_478_400_000;

test("a narrow chart opens with the day's traded history instead of two recent 15m bars", () => {
  const trades = Array.from({ length: 12 }, (_, i) => NOW - (24 - i * 2) * HOUR);
  assert.equal(contextInterval(trades, { range: "24h", interval: "15m" }, NOW, 248), "1h");
});

test("a wide chart retains a finer interval when the same history fits", () => {
  const trades = Array.from({ length: 32 }, (_, i) => NOW - (32 - i) * HOUR / 4);
  assert.equal(contextInterval(trades, { range: "24h", interval: "15m" }, NOW, 850), "15m");
  assert.equal(contextInterval(trades, { range: "24h", interval: "15m" }, NOW, 248), "15m");
});

test("an old coin's short trading burst stays detailed instead of collapsing to a daily candle", () => {
  const trades = Array.from({ length: 20 }, (_, i) => NOW - 240 * HOUR + i * HOUR / 4);
  assert.equal(contextInterval(trades, { range: "all", interval: "15m" }, NOW, 248), "15m");
});

test("duplicate source buckets do not manufacture context", () => {
  const trades = Array.from({ length: 12 }, (_, i) => NOW - (24 - i * 2) * HOUR);
  assert.equal(contextInterval([...trades, ...trades], { range: "24h", interval: "15m" }, NOW, 248), "1h");
});

test("genuinely short history, empty reads and Live retain their honest granularity", () => {
  assert.equal(contextInterval([NOW - HOUR / 2, NOW - HOUR / 4], { range: "all", interval: "15m" }, NOW, 248), "15m");
  assert.equal(contextInterval([], { range: "all", interval: "15m" }, NOW, 248), "15m");
  assert.equal(contextInterval([NOW], { range: "live", interval: "1s" }, NOW, 248), "1s");
});


test("history before a bounded range cannot count as visible context", () => {
  const older = Array.from({ length: 30 }, (_, i) => NOW - (48 - i / 4) * HOUR);
  const recent = [NOW - HOUR, NOW - HOUR / 2];
  assert.equal(contextCount([...older, ...recent], { range: "24h", interval: "15m" }, NOW, 248), 2);
});


test("All exposes a multi-day move instead of declaring eight recent candles sufficient", () => {
  const trades = Array.from({ length: 240 }, (_, i) => NOW - (240 - i) * HOUR);
  assert.equal(contextInterval(trades, { range: "all", interval: "1h" }, NOW, 248), "1d");
  assert.equal(contextInterval(trades, { range: "all", interval: "1h" }, NOW, 850), "4h");
  const burst = Array.from({ length: 32 }, (_, i) => NOW - (32 - i) * HOUR / 4);
  assert.equal(contextInterval(burst, { range: "all", interval: "15m" }, NOW, 248), "15m", "most of the burst already fits");
});


test("a resize can replace a cropped intraday All view with a readable overview", () => {
  const hours = Array.from({ length: 240 }, (_, i) => NOW - (240 - i) * HOUR);
  const days = [...new Set(hours.map(at => Math.floor(at / (24 * HOUR)) * 24 * HOUR))];
  assert.equal(contextImproves(days, { range: "all", interval: "1d" }, hours, { range: "all", interval: "1h" }, NOW, 248), true);
  assert.equal(contextImproves(days.slice(-2), { range: "all", interval: "1d" }, hours, { range: "all", interval: "1h" }, NOW, 248), false);
});


test("fine All pages must retain the older traded weeks already established", () => {
  const week = 7 * 24 * HOUR;
  const known = [NOW - 2 * week, NOW - week];
  const minutes = Array.from({ length: 12 }, (_, i) => NOW - (12 - i) * 60_000);
  assert.equal(contextImproves(minutes, { range: "all", interval: "1m" }, known, { range: "all", interval: "1w" }, NOW, 248), false);
  assert.equal(contextProbeInterval([NOW - 3 * week, ...known], { range: "all", interval: "1w" }, NOW, 248), "1d", "three broad buckets also probe real detail");
});

test("a finer page containing only the newest week cannot replace both known weeks", () => {
  const monday = Date.UTC(2026, 10, 23);
  const day = 24 * HOUR;
  const weeks = [monday - 7 * day, monday];
  const truncated = Array.from({ length: 12 }, (_, i) => monday + i * 4 * HOUR);
  assert.equal(contextImproves(truncated, { range: "all", interval: "4h" }, weeks, { range: "all", interval: "1w" }, monday + 2 * day, 248), false);
});
