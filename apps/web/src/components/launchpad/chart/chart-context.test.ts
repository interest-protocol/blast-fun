import assert from "node:assert/strict";
import test from "node:test";
import { candleBucketStart } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { barFit, fillGaps, initialBarEnd } from "#web/components/charts/kline/kline-model.ts";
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
  assert.equal(contextInterval(trades, { range: "24h", interval: "15m" }, NOW, 248), "1h");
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
  assert.equal(contextInterval(burst, { range: "all", interval: "15m" }, NOW, 248), "1h", "include the start of the burst instead of accepting a cropped majority");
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


test("an earlier peak cannot disappear just because twenty recent candles fit", () => {
  const times = [NOW - 100 * HOUR, ...Array.from({ length: 20 }, (_, i) => NOW - (20 - i) * HOUR)];
  const next = { range: "all", interval: contextInterval(times, { range: "all", interval: "1h" }, NOW, 248) } as const;
  assert.equal(next.interval, "4h");
  const overview = [...new Set(times.map(at => candleBucketStart(next.interval, at)))];
  assert.equal(contextCount(overview, next, NOW, 248), overview.length, "the early peak and latest move are both visible");
  assert.equal(contextImproves(overview, next, times, { range: "all", interval: "1h" }, NOW, 248), true);
});

test("a seven-candle overview beats a busy view that omits the beginning of the move", () => {
  const times = [NOW - 6 * 24 * HOUR, ...Array.from({ length: 20 }, (_, i) => NOW - (20 - i) * HOUR)];
  const days = [...new Set(times.map(at => candleBucketStart("1d", at)))];
  assert.ok(days.length < 8);
  assert.equal(contextImproves(days, { range: "all", interval: "1d" }, times, { range: "all", interval: "1h" }, NOW, 248), true);
});

for (const width of [248, 318, 850]) {
  test(`context counts match actual capped-gap plot geometry at ${width}px`, () => {
    for (const times of [
      [NOW - 90 * 24 * HOUR, NOW - 60 * 24 * HOUR, NOW - HOUR],
      Array.from({ length: 20 }, (_, i) => NOW - 240 * HOUR + i * HOUR / 4),
      Array.from({ length: 120 }, (_, i) => NOW - (120 - i) * HOUR / 4),
    ]) {
      const bars = fillGaps(times.map(timestamp => ({ timestamp, open: 1, high: 1, low: 1, close: 1, volume: 1 })), "15m", NOW);
      const { space, offset } = barFit(width, bars.length);
      const capacity = Math.max(1, Math.floor((width - offset) / space));
      const end = initialBarEnd(bars, capacity);
      const shown = bars.slice(Math.max(0, end - capacity + 1), end + 1).filter(bar => bar.volume > 0);
      assert.equal(contextCount(times, { range: "all", interval: "15m" }, NOW, width), shown.length);
    }
  });
}


test("a complete overview wins even when a cropped peak shares its first hour", () => {
  const start = Date.UTC(2026, 11, 1);
  const times = Array.from({ length: 30 }, (_, i) => start + i * HOUR / 4);
  const now = times.at(-1)!;
  const hourly = [...new Set(times.map(at => candleBucketStart("1h", at)))];
  const detail = { range: "all", interval: "15m" } as const;
  const overview = { range: "all", interval: "1h" } as const;
  assert.equal(contextCount(times, detail, now, 248), 29);
  assert.equal(contextImproves(hourly, overview, times, detail, now, 248), true);
  assert.equal(contextImproves(times, detail, hourly, overview, now, 248), false);
});


test("history beyond the weekly phone capacity stays available behind a readable recent view", () => {
  const end = candleBucketStart("1w", NOW);
  const times = Array.from({ length: 40 }, (_, i) => end - (39 - i) * 7 * 24 * HOUR);
  const controls = { range: "all", interval: "1w" } as const;
  assert.equal(contextInterval(times, controls, end, 248), "1w");
  assert.equal(contextCount(times, controls, end, 248), 29);
  const bars = fillGaps(times.map(timestamp => ({ timestamp, open: 1, high: 1, low: 1, close: 1, volume: 1 })), "1w", end);
  assert.equal(bars.length, 40, "older history is retained for panning");
  assert.equal(bars.at(-1)!.timestamp, end);
  assert.equal(contextCount(times, controls, end, 850), 40);
});
