import assert from "node:assert/strict";
import test from "node:test";

import { fiveMinuteMove, flowCounts, FLOW_SERVES_MS, flowOf, type FlowPage, type FlowTrade } from "./coin-flow.ts";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 30, 12);
const candle = (minutesAgo: number, buys: number, sells: number, volumeUsd: string | null = "10", close = "1") =>
  ({ bucketStart: NOW - minutesAgo * MINUTE, buys, sells, volumeUsd, close });
const page = (...candles: FlowPage["candles"]): FlowPage => ({ checkpoint: 100, timestampMs: NOW, candles });
const trade = (checkpoint: number, side: "buy" | "sell", minutesAgo = 0): FlowTrade => ({ checkpoint, side, timestampMs: NOW - minutesAgo * MINUTE });

test("a window counts its own buckets, and the clock takes one out of it without a read", () => {
  const read = page(candle(90, 50, 50), candle(30, 4, 1), candle(3, 2, 3));
  assert.deepEqual(flowCounts("5m", read, [], NOW, true), { buys: 2, sells: 3, usd: "10", partial: false });
  assert.deepEqual(flowCounts("1h", read, [], NOW, true), { buys: 6, sells: 4, usd: "20", partial: false });
  assert.deepEqual(flowCounts("5m", read, [], NOW + 4 * MINUTE, true), { buys: 0, sells: 0, usd: null, partial: false });
});

test("a streamed trade is added once: never one that the page has counted, nor one from before the window", () => {
  const read = page(candle(3, 2, 3));
  const landed = [trade(100, "buy"), trade(101, "buy"), trade(102, "sell"), trade(103, "sell", 7)];
  const five = flowCounts("5m", read, landed, NOW, true)!;
  assert.deepEqual([five.buys, five.sells], [3, 4]);
  const hour = flowCounts("1h", read, landed, NOW, true)!;
  assert.deepEqual([hour.buys, hour.sells], [3, 5]);
});

test("a listed coin has no count for a window our record does not reach; a launch's record is its whole life", () => {
  const read = page(candle(30, 4, 1));
  assert.equal(flowCounts("1h", read, [], NOW, false), null, "half an hour never stands for an hour");
  assert.deepEqual(flowCounts("1h", read, [], NOW, true), { buys: 4, sells: 1, usd: "10", partial: false });
  assert.deepEqual(flowCounts("1h", page(candle(61, 9, 9), candle(30, 4, 1)), [], NOW, false), { buys: 4, sells: 1, usd: "10", partial: false });
  // No trades at all is a zero for a launch, and no answer for a coin whose record is empty.
  assert.deepEqual(flowCounts("1h", page(), [], NOW, true), { buys: 0, sells: 0, usd: null, partial: false });
  assert.equal(flowCounts("1h", page(), [], NOW, false), null);
});

test("a page that failed or grew old counts nothing, and one on its way says so", () => {
  const read = page(candle(30, 4, 1));
  assert.equal(flowCounts("1h", null, [], NOW, true), null);
  assert.equal(flowCounts("1h", read, [], NOW + FLOW_SERVES_MS + 1, true), null);
  const flow = flowOf({ short: undefined, long: read }, [], NOW, true);
  assert.deepEqual([flow["5m"], flow["1h"], flow["6h"]?.buys, flow["24h"]?.sells], [undefined, undefined, 4, 1]);
});

test("trades nobody priced leave the dollars partial, and never read as zero dollars", () => {
  const { usd, partial, buys } = flowCounts("1h", page(candle(30, 4, 1, null)), [], NOW, true)!;
  assert.deepEqual({ usd, partial, buys }, { usd: null, partial: true, buys: 4 });
});

test("the five-minute move compares the price with the last close from before the five minutes", () => {
  const read = page(candle(40, 1, 0, "1", "2"), candle(6, 1, 0, "1", "4"), candle(2, 1, 0, "1", "5"));
  assert.equal(fiveMinuteMove(read, "6", NOW), 5_000);
  assert.equal(fiveMinuteMove(read, null, NOW), 2_500, "without a live price the last close stands");
  assert.equal(fiveMinuteMove(page(candle(40, 1, 0, "1", "2")), "2", NOW), 0, "a quiet coin has not moved, which is a zero");
  assert.equal(fiveMinuteMove(page(candle(2, 1, 0)), "6", NOW), null, "a coin with no price that long ago has no move");
  assert.equal(fiveMinuteMove(null, "6", NOW), null);
});
