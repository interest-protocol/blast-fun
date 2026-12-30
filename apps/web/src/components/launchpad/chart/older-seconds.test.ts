import assert from "node:assert/strict";
import test from "node:test";

import type { ChartCandle, ChartCandlePage } from "./chart-model.ts";
import { addOlder, followLive, liveStartOf, olderRequest, wholePage, type HeldSeconds } from "./older-seconds.ts";

const MINUTE = 60_000;
const candle = (second: number): ChartCandle => ({ bucketStart: second * 1_000, open: "1", high: "1", low: "1", close: "1", volumeQuote: 1n, trades: 1 });
const candles = (from: number, to: number, step = 1) => Array.from({ length: Math.ceil((to - from) / step) }, (_, index) => candle(from + index * step));
const seconds = (list: readonly ChartCandle[]) => list.map(({ bucketStart }) => bucketStart / 1_000);
const page = (list: readonly ChartCandle[], truncated = true) => ({ candles: list, truncated });
const whole = (held: HeldSeconds) => wholePage(page(held.live) as unknown as ChartCandlePage, held);
const answer = (list: readonly ChartCandle[], through: number) => ({ candles: list, through: through * 1_000 });

test("older seconds join the live ones once each, page after page, down to the first trade", () => {
  let held = followLive(undefined, page(candles(1_000, 1_100)));
  const request = olderRequest(held, 130)!;
  assert.deepEqual(request, { interval: "1s", to: 17 * MINUTE, limit: 500 }, "a page viewers of one coin share");
  held = addOlder(held, request, answer(candles(520, 1_020), 1_200))!;
  assert.deepEqual(seconds(whole(held).candles), seconds(candles(520, 1_100)), "what the page repeats counts once");
  assert.equal(held.complete, false);
  const last = olderRequest(held, 1_500)!;
  assert.deepEqual([last.to, last.limit], [9 * MINUTE, 2_000], "a plot zoomed far out asks for as much as one read gives");
  held = addOlder(held, last, answer(candles(300, 540), 1_200))!;
  assert.deepEqual([held.older[0]!.bucketStart, held.complete, olderRequest(held, 130)], [300_000, true, null], "a page not full ends at the first trade");
  assert.equal(whole(held).truncated, false);
});

test("a second the live page rolls past stays, and none is in both", () => {
  const start = followLive(undefined, page(candles(0, 50)));
  const rolled = followLive(start, page(candles(10, 60)));
  assert.deepEqual(seconds([...rolled.older, ...rolled.live]), seconds(candles(0, 60)));
  assert.equal(followLive(rolled, { candles: rolled.live, truncated: true }), rolled, "nothing changed");
  const wider = followLive(rolled, page(candles(5, 61)));
  assert.deepEqual(seconds([...wider.older, ...wider.live]), seconds(candles(0, 61)), "a corrected page replaces its own seconds");
});

test("live trades that start after everything held never leave a hole behind", () => {
  const held = addOlder(followLive(undefined, page(candles(1_000, 1_050))), { to: 1_000_000, limit: 500 }, answer(candles(500, 1_000), 1_100))!;
  const later = followLive(held, page(candles(2_000, 2_050)));
  assert.deepEqual([later.older.length, later.complete], [0, false], "the trades between were never read");
  assert.equal(addOlder(later, { to: 1_000_000, limit: 500 }, answer(candles(500, 1_000), 1_100)), null, "nor does a read asked for before");
  assert.equal(followLive(held, page(candles(2_000, 2_050), false)).complete, true, "a page from the first trade holds them all");
});

test("a read from before the oldest live second was over is not taken", () => {
  const held = followLive(undefined, page(candles(1_000, 1_050)));
  assert.equal(addOlder(held, olderRequest(held, 130)!, answer(candles(500, 990), 995)), null);
});

test("a coin whose whole tape is here asks for nothing", () => {
  assert.equal(olderRequest(followLive(undefined, page(candles(0, 20), false)), 130), null);
  assert.equal(olderRequest(followLive(undefined, page([])), 130), null, "nor one that never traded");
});

test("a chart left open lets its oldest seconds go, but none the viewer went back for", () => {
  const roll = (from: ReturnType<typeof followLive>) => {
    let held = from;
    for (let at = 1_000; at <= 8_000; at += 1_000) held = followLive(held, page(candles(at, at + 1_800)));
    return held;
  };
  const left = roll(followLive(undefined, page(candles(0, 1_800))));
  assert.ok(left.older.length <= 5_000 && !left.complete);
  assert.deepEqual(seconds([...left.older, ...left.live]), seconds(candles(left.older[0]!.bucketStart / 1_000, 9_800)), "what stays has no hole");
  const read = roll({ ...followLive(undefined, page(candles(0, 1_800))), read: true });
  assert.equal(read.older[0]!.bucketStart, 0);
});

test("Live starts at the pool's oldest candle, and at the curve's once the pool is all there", () => {
  const curve = page(candles(0, 10), false);
  assert.equal(liveStartOf([curve, page(candles(100, 110))], 7), 100_000, "trades between the two may be missing");
  assert.equal(liveStartOf([curve, page(candles(100, 110), false)], 7), 0);
  assert.equal(liveStartOf([curve, page([], false)], 7), 0, "a pool nobody traded in yet");
  assert.equal(liveStartOf([], 7), 7);
});
