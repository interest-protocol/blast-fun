import assert from "node:assert/strict";
import test from "node:test";
import { contextCount, contextInterval } from "./chart-context.ts";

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
