import assert from "node:assert/strict";
import test from "node:test";

import { listedDayCounts, poolPressureSwaps, recentTrades } from "./listed-pressure.ts";

const day = { scope: "cetus_bluefin", count: 40, sides: { buys: 30, sells: 10 }, to_ms: 100, market_checkpoint: 7 } as const;
const priced = [
  { side: "sell", sender: "0x1", timestamp_ms: 102, usd_value: "10" },
  { side: "buy", sender: "0x2", timestamp_ms: 101, usd_value: "30" },
] as const;
const dollars = { bought: 30, sold: 10, buyers: 1, sellers: 1, unpriced: 0, window: "recent" };

test("the DEXes' count of the day comes with the time and checkpoint it was counted to, and never as no trades", () => {
  assert.deepEqual(listedDayCounts(day), { trades: { buys: 30, sells: 10 }, atMs: 100, checkpoint: 7 });
  assert.equal(listedDayCounts({ ...day, sides: undefined }), null);
  assert.equal(listedDayCounts({ ...day, count: 0, sides: { buys: 0, sells: 0 } }), null);
});

test("the last trades give their own counts, dollars, wallets and time, however old they are", () => {
  assert.deepEqual(recentTrades({ swaps: priced, live: false }), { trades: { buys: 1, sells: 1 }, pressure: dollars, count: 2, at: 102, live: false });
  const rows = Array.from({ length: 21 }, (_, i) => ({ ...priced[i % 2]!, timestamp_ms: 9_000 - i }));
  const sample = recentTrades({ swaps: rows, live: true })!;
  assert.deepEqual([sample.count, sample.trades, sample.pressure?.bought, sample.pressure?.sold, sample.at, sample.live], [20, { buys: 10, sells: 10 }, 300, 100, 9_000, true]);
  assert.equal(recentTrades({ swaps: [], live: true }), null);
});

test("an unpriced side keeps its count and gives no dollars, and a row without a side gives nothing", () => {
  const sell = { kind: "venue_sell", actor: "0x1", checkpoint: 2, timestampMs: 120 } as const;
  const buy = { kind: "venue_buy", actor: "0x2", checkpoint: 1, timestampMs: 110, volumeUsd: "20" } as const;
  const sample = recentTrades({ swaps: poolPressureSwaps([sell, buy, buy]), live: false })!;
  assert.deepEqual([sample.trades, sample.pressure], [{ buys: 2, sells: 1 }, null]);
  // A sell recorded with $0 has no price either: the bar never says 100% buying over it.
  assert.equal(recentTrades({ swaps: poolPressureSwaps([{ ...sell, volumeUsd: "0" }, buy]), live: false })!.pressure, null);
  assert.equal(recentTrades({ swaps: poolPressureSwaps([{ ...sell, volumeUsd: "0" }, { ...sell, volumeUsd: "5" }, buy]), live: false })!.pressure!.unpriced, 1);
  assert.deepEqual(poolPressureSwaps([{ ...sell, kind: "unrecognized" }, buy]), []);
});

test("a missing trade time never borrows the age of an older trade", () => {
  for (const timestamp_ms of [NaN, 0, Infinity]) assert.equal(recentTrades({ swaps: [{ ...priced[0], timestamp_ms }, priced[1]], live: false })!.at, null);
});

test("an anonymous pool trade keeps its amount without inventing wallets", () => {
  const swaps = poolPressureSwaps([
    { kind: "venue_buy", actor: "0x1", checkpoint: 2, timestampMs: 120, volumeUsd: "30" },
    { kind: "venue_sell", actor: null, checkpoint: 1, timestampMs: 110, volumeUsd: "10" },
  ]);
  assert.deepEqual(recentTrades({ swaps, live: false })!.pressure, { ...dollars, sellers: null });
});
