import assert from "node:assert/strict";
import test from "node:test";

import {
  HOT_BASE_WINDOW_MS,
  HOT_GATE,
  HOT_WINDOW_MS,
  hotAccel,
  isHot,
  type HeatCounts,
} from "@blast/server/modules/social/home/heat.ts";

const RECENT_MINUTES = HOT_WINDOW_MS / 60_000;
const BASE_MINUTES = HOT_BASE_WINDOW_MS / 60_000;

/**
 * A coin just over every gate: 6 buyers and 20 trades worth $1,000 in the
 * last five minutes (4 trades a minute), against 60 trades in the hour
 * (1 a minute), so it runs at four times its own pace.
 */
const HOT: HeatCounts = { buyers: 6, trades: 20, volumeUsd: 1_000, baseTrades: 60 };
const counts = (over: Partial<HeatCounts> = {}): HeatCounts => ({ ...HOT, ...over });

test("heat: a coin over every gate is hot, and the gates are the documented ones", () => {
  assert.equal(isHot(HOT), true);
  assert.deepEqual(HOT_GATE, { buyers: 3, volumeUsd: 330, trades: 6, accel: 2, baseRatePerMinute: 0.2, breadthRatio: 0.5 });
  assert.equal(hotAccel(HOT), (20 / RECENT_MINUTES) / (60 / BASE_MINUTES));
});

test("heat: a coin with nothing in the last five minutes is never hot, whatever its hour did", () => {
  assert.equal(isHot({ buyers: 0, trades: 0, volumeUsd: 0, baseTrades: 0 }), false);
  // The 24-hour flame's worst case: one big buy and then silence. The hour still holds its trade.
  assert.equal(isHot({ buyers: 0, trades: 0, volumeUsd: 0, baseTrades: 1 }), false);
});

test("heat: one whale buy is not attention — the buyer and trade floors refuse it", () => {
  assert.equal(isHot(counts({ buyers: 1, trades: 1, volumeUsd: 40_000, baseTrades: 1 })), false, "$40,000 from one wallet");
  // Even at the trade floor, one wallet is below the buyer floor.
  assert.equal(isHot(counts({ buyers: 1, trades: HOT_GATE.trades, volumeUsd: 40_000, baseTrades: HOT_GATE.trades })), false);
});

test("heat: many tiny self-trades from a few wallets fail the breadth ratio", () => {
  // 3 buyers churning 200 trades: 3 × 3 / 200 = 0.045, far under 0.5.
  assert.equal(isHot(counts({ buyers: 3, trades: 200, volumeUsd: 5_000, baseTrades: 200 })), false);
  // The ratio allows six trades per buyer and no more.
  assert.equal(isHot(counts({ buyers: 3, trades: 18, volumeUsd: 1_000, baseTrades: 18 })), true, "3 × 3 / 18 = 0.5, exactly at the gate");
  assert.equal(isHot(counts({ buyers: 3, trades: 19, volumeUsd: 1_000, baseTrades: 19 })), false, "3 × 3 / 19 < 0.5");
});

test("heat: each floor refuses the row just under it and passes it just over", () => {
  // Buyers. Trades are held at six per buyer so the breadth ratio never decides this.
  const atBuyers = (buyers: number) => counts({ buyers, trades: Math.max(HOT_GATE.trades, buyers * 2), baseTrades: 1 });
  assert.equal(isHot(atBuyers(HOT_GATE.buyers - 1)), false);
  assert.equal(isHot(atBuyers(HOT_GATE.buyers)), true);

  // Volume, to the cent.
  assert.equal(isHot(counts({ volumeUsd: HOT_GATE.volumeUsd - 0.01 })), false);
  assert.equal(isHot(counts({ volumeUsd: HOT_GATE.volumeUsd })), true);

  // Trades. Buyers stay well over their floor, and the baseline stays quiet, so only this gate moves.
  const atTrades = (trades: number) => counts({ buyers: 6, trades, baseTrades: trades });
  assert.equal(isHot(atTrades(HOT_GATE.trades - 1)), false);
  assert.equal(isHot(atTrades(HOT_GATE.trades)), true);
});

test("heat: pace is measured against the coin's own hour, so a coin busy all day is not hot", () => {
  // 20 trades in five minutes is 4 a minute. At 240 trades an hour the coin already ran at 4 a minute.
  assert.equal(hotAccel(counts({ baseTrades: 240 })), 1);
  assert.equal(isHot(counts({ baseTrades: 240 })), false, "the same pace as its own hour");
  // Twice its own pace is the gate: 120 trades an hour is 2 a minute, against 4 now.
  assert.equal(isHot(counts({ baseTrades: 120 })), true);
  assert.equal(isHot(counts({ baseTrades: 121 })), false, "just under twice its hour");
});

test("heat: the baseline floor lets a quiet coin's first flurry count, and never divides by zero", () => {
  // A coin whose only trades are the recent ones: the hour holds them, the floor still bounds the pace.
  const first = counts({ buyers: 6, trades: 20, volumeUsd: 1_000, baseTrades: 20 });
  assert.equal(hotAccel(first), (20 / RECENT_MINUTES) / Math.max(20 / BASE_MINUTES, HOT_GATE.baseRatePerMinute));
  assert.equal(isHot(first), true);
  // At the floor the pace never blows up: six trades over a dead hour is 1.2 a minute against 0.2.
  assert.ok(Math.abs(hotAccel({ buyers: 3, trades: 6, volumeUsd: 330, baseTrades: 6 }) - 6) < 1e-9);
  assert.equal(Number.isFinite(hotAccel({ buyers: 0, trades: 0, volumeUsd: 0, baseTrades: 0 })), true);
});
