import assert from "node:assert/strict";
import test from "node:test";
import { firstFullDay, vwapMissing } from "./vwap-days.ts";

test("a day's VWAP needs its candles from 00:00 UTC, and candles under a day", () => {
  const DAY = 86_400_000, HOUR = DAY / 24, start = 20_000 * DAY;
  const drawn = (first: number, count: number, truncated?: boolean) => [{ source: "venue" as const, page: {
    poolKey: "cetus:0x1", source: "venue" as const, venue: "cetus", interval: "1h" as const, migration: null, truncated,
    candles: Array.from({ length: count }, (_, index) => ({ bucketStart: first + index * HOUR, open: "1", high: "1", low: "1", close: "1", volumeQuote: 1n, trades: 1 })),
  } }];
  const all = { interval: "1h" as const, limit: 2_000, capped: true };
  assert.equal(firstFullDay(drawn(start + 5 * HOUR, 3), all), 0, "a coin's whole history starts with its first trade");
  assert.equal(firstFullDay(drawn(start + 5 * HOUR, 3, true), all), 20_001, "older candles were left unread");
  assert.equal(firstFullDay(drawn(start + 9 * HOUR, 3), { interval: "1h", from: start + 8 * HOUR, limit: 7, capped: false }), 20_001);
  const curve = { ...drawn(start, 3)[0]!, source: "curve" as const, observedAt: start + 13 * HOUR };
  assert.equal(firstFullDay(drawn(start + 12 * HOUR, 3), all, start + 12 * HOUR), 20_001, "the morning's trades were on a curve that is not drawn");
  assert.equal(firstFullDay([curve, ...drawn(start + 12 * HOUR, 3)], all, start + 12 * HOUR), 0);
  assert.equal(firstFullDay([{ ...curve, observedAt: start + 11 * HOUR }, ...drawn(start + 12 * HOUR, 3)], all, start + 12 * HOUR), 20_001, "the curve's last hour was never read");
  const view = (interval: "1h" | "1d", day: number) => ({ drawn: drawn(start + 9 * HOUR, 3), firstFullDay: day, controls: { interval, range: "24h" as const } });
  assert.equal(vwapMissing(view("1h", 0)), undefined, "every day has its line");
  assert.equal(vwapMissing(view("1h", 20_000)), "From Oct 4, 00:00 UTC", "the plot can still hold the day before");
  assert.equal(vwapMissing(view("1h", 19_990)), undefined, "a range longer than the coin's life names no day before its launch");
  assert.equal(vwapMissing(view("1h", 20_001)), "Needs candles from 00:00 UTC");
  const from = (first: number, count: number) => vwapMissing({ ...view("1h", 0), drawn: drawn(first, count) });
  for (const count of [1, 2, 3]) assert.equal(from(start, count), undefined, "one candle is enough for a mark");
  assert.equal(vwapMissing({ ...view("1h", 20_001), drawn: drawn(start + 9 * HOUR, 20) }), "From Oct 5, 00:00 UTC", "the newest day has its line, the one before it is cut");
  assert.equal(vwapMissing(view("1d", 0)), "Needs candles under 1d");
});
