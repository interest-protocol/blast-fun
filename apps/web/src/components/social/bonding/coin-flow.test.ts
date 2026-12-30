import assert from "node:assert/strict";
import test from "node:test";

import { liveCoinStats, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import { fiveMinuteMove, flowCounts, FLOW_SERVES_MS, flowOf, flowSides, unheardMs, type FlowCounts, type FlowPage, type FlowTrade, type Unheard } from "./coin-flow.ts";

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
  // A page with no candle at all has no history to tell, for either: it never reads as no trades.
  assert.equal(flowCounts("1h", page(), [], NOW, true), null);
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

test("time the stream was away counts against each window, and never as no trades", () => {
  const away = (from: number | null, to: number | null): Unheard => ({ from: from === null ? null : NOW + from * 1_000, to: to === null ? null : NOW + to * 1_000 });
  const later = NOW + 120_000;
  assert.equal(unheardMs([away(null, 5), away(60, 80)], NOW, later), 25_000, "before the stream first came, and one drop");
  assert.equal(unheardMs([away(null, -30), away(100, null)], NOW, later), 20_000, "a page is only short of what came after it");
  const read = page(candle(90, 1, 1), candle(30, 4, 1), candle(2, 2, 3));
  const known = (unheard: readonly Unheard[], now = later) => Object.values(flowOf({ short: read, long: { ...read, candles: [candle(1_500, 1, 0), ...read.candles] } }, [], now, true, unheard)).map((counts) => counts !== null);
  assert.deepEqual(known([away(null, 5)]), [true, true, true, true]);
  assert.deepEqual(known([away(null, 5), away(60, 100)]), [false, true, true, true], "forty seconds are too much of five minutes");
  assert.deepEqual(known([away(null, null)], NOW + 7 * MINUTE), [false, false, true, true]);
  assert.equal(fiveMinuteMove(read, null, later, [away(60, null)]), null, "a stale close is not a price that did not move");
  assert.equal(fiveMinuteMove(read, null, later, [away(null, 5)]), 0);
});

const DAY: Pressure = { bought: 12, sold: 0, buyers: 2, sellers: 0, unpriced: 0, window: "24h" };
const COUNTS: FlowCounts = { buys: 3, sells: 1, usd: "20", partial: false };
const frame = (over: Partial<LiveCoinStats["windows"]["24h"]>, lifecycle = "live"): LiveCoinStats => {
  const empty = liveCoinStats({ type: "coin_stats", pool_key: "curve:0x1", checkpoint: 9, timestamp_ms: NOW, lifecycle } as unknown as Parameters<typeof liveCoinStats>[0]);
  const all = { ...empty.windows["24h"], ...over };
  return { ...empty, windows: { "5m": all, "1h": all, "6h": all, "24h": all } };
};
const sides = (over: Partial<Parameters<typeof flowSides>[0]>) => flowSides({ window: "24h", counts: COUNTS, stats: null, day: null, listed: null, now: NOW, ...over });

test("the bar never weighs dollars that contradict the counts beside it", () => {
  // Reviewed at bd8da8378: 0 buys and 1 sell stood over a bar that was all buying.
  assert.deepEqual(sides({ counts: { ...COUNTS, buys: 0, sells: 1 }, day: DAY }), { trades: { ...COUNTS, buys: 0, sells: 1 }, pressure: null });
  assert.equal(sides({ day: DAY }).pressure, null, "a sell with no dollars sold");
  assert.equal(sides({ day: { ...DAY, sold: 4 } }).pressure?.bought, 12);
  assert.deepEqual(sides({ window: "1h", day: { ...DAY, sold: 4 } }), { trades: COUNTS, pressure: null }, "the day's dollars are no hour's");
});

test("a curve's fresh frame gives a window's counts, dollars and wallets together", () => {
  const live = { buys: 5, sells: 2, boughtUsd: "50", soldUsd: "8", buyers: 4, sellers: 1 };
  assert.deepEqual(sides({ stats: frame(live), window: "5m" }), { trades: { buys: 5, sells: 2 }, pressure: { bought: 50, sold: 8, buyers: 4, sellers: 1, unpriced: 0, window: "5m" } });
  assert.deepEqual(sides({ stats: frame({ ...live, soldUsd: null }) }), { trades: { buys: 5, sells: 2 }, pressure: null });
  assert.deepEqual(sides({ stats: frame({ ...live, soldUsd: "0" }) }).pressure, null);
  assert.equal(sides({ stats: frame(live), window: "5m", now: NOW + 31_000 }).trades, COUNTS, "five minutes have moved on");
  assert.equal(sides({ stats: frame(live, "migrated") }).trades, COUNTS, "after graduation a frame counts the curve alone");
});

test("a listed coin nobody counted falls back to the DEX's day, then to its last trades by name", () => {
  const recent = { trades: { buys: 12, sells: 8 }, pressure: { ...DAY, sold: 4 }, count: 20, at: NOW, live: true };
  const listed = { day: { buys: 30, sells: 10 }, recent };
  assert.deepEqual(sides({ counts: null, listed }), { trades: listed.day, pressure: null });
  assert.deepEqual(sides({ counts: null, listed: { day: null, recent } }), { trades: recent.trades, pressure: recent.pressure, lastTrades: 20 });
  assert.deepEqual(sides({ counts: null, day: DAY, listed: { day: null, recent } }), { trades: null, pressure: DAY }, "the day's own dollars come first");
  assert.deepEqual(sides({ counts: undefined, listed: { day: null, recent } }), { trades: undefined, pressure: null }, "nothing stands in while the count is read");
  assert.deepEqual(sides({ counts: null, window: "1h", listed }), { trades: null, pressure: null });
  assert.deepEqual(sides({ counts: COUNTS, listed }), { trades: COUNTS, pressure: null });
});
