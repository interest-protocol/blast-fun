import assert from "node:assert/strict";
import test from "node:test";

import type { ChartCandle, ChartCandlePage } from "./chart-model.ts";
import { addOlder, addSeconds, missingSeconds, secondRequest, followLive, liveStartOf, olderRequest, wholePage, type HeldSeconds } from "./older-seconds.ts";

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

test("a chart left open lets its oldest seconds go, and those the viewer went back for only after as many more", () => {
  const roll = (from: ReturnType<typeof followLive>) => {
    let held = from;
    for (let at = 1_000; at <= 8_000; at += 1_000) held = followLive(held, page(candles(at, at + 1_800)));
    return held;
  };
  const left = roll(followLive(undefined, page(candles(0, 1_800))));
  assert.ok(left.older.length <= 2_000 && !left.complete);
  assert.deepEqual(seconds([...left.older, ...left.live]), seconds(candles(left.older[0]!.bucketStart / 1_000, 9_800)), "what stays has no hole");
  const start = followLive(undefined, page(candles(9_000, 10_800)));
  const read = addOlder(start, { to: 9_000_000, limit: 9_000 }, answer(candles(0, 9_000), 10_800))!;
  const later = (from: HeldSeconds, first: number, last: number) => {
    let held = from;
    for (let at = first; at <= last; at += 1_000) held = followLive(held, page(candles(at, at + 1_800)));
    return held;
  };
  const kept = later(read, 10_000, 11_000);
  assert.equal(kept.older[0]!.bucketStart, 0);
  const long = later(kept, 12_000, 60_000);
  assert.ok(long.older.length <= 11_000 && !long.complete, "a tab left open for days does not grow without end");
});

test("Live starts at the pool's oldest candle, and at the curve's once the pool is all there", () => {
  const curve = page(candles(0, 10), false);
  assert.equal(liveStartOf([curve, page(candles(100, 110))], 7), 100_000, "trades between the two may be missing");
  assert.equal(liveStartOf([curve, page(candles(100, 110), false)], 7), 0);
  assert.equal(liveStartOf([curve, page([], false)], 7), 0, "a pool nobody traded in yet");
  assert.equal(liveStartOf([], 7), 7);
});

test("a second the live page begins inside is read whole once it is over, and counts once", () => {
  // Second 120 starts a minute: a page read up to it would leave it out.
  const cut = { ...candle(120), volumeQuote: 0n, trades: 0, unseen: true as const };
  const held = followLive(undefined, page([cut, ...candles(121, 125)]));
  const request = olderRequest(held, 130)!;
  assert.equal(request.to, 3 * MINUTE);
  const full = { ...candle(120), volumeQuote: 201n, trades: 201 };
  assert.equal(addOlder(held, request, answer([...candles(60, 120), full], 120.5)), null, "it was not over yet");
  const read = addOlder(held, request, answer([...candles(60, 120), full, candle(121)], 122))!;
  assert.deepEqual(seconds(whole(read).candles), seconds(candles(60, 125)));
  assert.equal(whole(read).candles.find(({ bucketStart }) => bucketStart === 120_000), full);
  const rolled = followLive(read, page(candles(122, 130)));
  assert.deepEqual(seconds(whole(rolled).candles), seconds(candles(60, 130)), "nor twice once the live page has left it");
  assert.equal(whole(rolled).candles.find(({ bucketStart }) => bucketStart === 120_000), full);
});

test("a live page from the first trade replaces what was held, also when it starts at the same second", () => {
  const held = { ...followLive(undefined, page(candles(10, 20))), older: candles(5, 10) };
  assert.deepEqual(seconds(whole(followLive(held, page(candles(10, 21), false))).candles), seconds(candles(10, 21)));
});

test("a second the connection was lost in is read by itself, and nothing else that is held changes", () => {
  const cut = { ...candle(120), volumeQuote: 0n, trades: 0, unseen: true as const };
  const first = followLive(undefined, page(candles(118, 121), false));
  assert.deepEqual(missingSeconds(first), []);
  const held = followLive(first, page([cut]));
  assert.deepEqual([missingSeconds(held), olderRequest(held, 130)], [[120_000], null]);
  const { to, limit } = secondRequest(120_000);
  assert.deepEqual([to, limit], [3 * MINUTE, 60]);
  const full = { ...candle(120), volumeQuote: 201n, trades: 201 };
  assert.equal(addSeconds(held, answer([candle(119)], 121)), held, "the page has it not");
  assert.equal(addSeconds(held, answer([full], 120.5)), held, "it was not over yet");
  const read = addSeconds(held, answer([{ ...candle(119) }, full], 121));
  assert.deepEqual(whole(read).candles, [candle(118), candle(119), full].map((each, index) => index < 2 ? held.older[index] : each));
  assert.equal(whole(read).candles[1], held.older[1], "a copy that says less does not replace what is held");
  assert.deepEqual([missingSeconds(read), read.room], [[], undefined], "nor does the chart keep more for it");
  // The live page went on before the answer came.
  const later = followLive(followLive(held, page([cut, candle(121)])), page(candles(121, 123)));
  assert.deepEqual(missingSeconds(later), [120_000]);
  // Or Live itself told the second whole, and a page read before that comes late.
  const told = followLive(followLive(held, page([{ ...candle(120), close: "7", trades: 9 }, candle(121)])), page(candles(121, 123)));
  assert.equal(addSeconds(told, answer([full], 123)), told);
  // The other way round, too: Live's word is the newer one, also once the second rolls on.
  const corrected = followLive(read, page([{ ...candle(120), close: "7", trades: 9 }, candle(121)]));
  assert.deepEqual(whole(corrected).candles.map(({ close }) => close).slice(-2), ["7", candle(121).close]);
  assert.equal(followLive(corrected, page(candles(121, 123))).older.at(-1)!.close, "7");
  // What was read before is gone for good: a second cut again is read again.
  const again = followLive(corrected, page([{ ...cut, close: "7" }, candle(121)]));
  assert.deepEqual(missingSeconds(again), [120_000]);
  // Each loss is counted, so an answer from before it can be told apart. The page going on inside that second is no new one.
  assert.deepEqual([held, read, corrected, again, followLive(again, page([{ ...cut, close: "8" }, candle(121)]))].map(({ losses }) => losses), [1, 1, 1, 2, 2]);
  const late = { ...answer([full, candle(121)], 123), asked: 1 };
  assert.equal(addSeconds(again, late), again);
  assert.deepEqual(missingSeconds(addSeconds(again, { ...late, asked: 2 })), []);
  // Two lost in one minute take one read, also when Live tells one of them first.
  const lost = (at: number) => ({ ...candle(at), volumeQuote: 0n, trades: 0, unseen: true as const });
  const two = followLive({ ...followLive(undefined, page(candles(128, 131), false)), older: [lost(127)] }, page([lost(130)]));
  assert.deepEqual(missingSeconds(two), [127_000, 130_000]);
  const minute = answer([candle(127), candle(130)], 131);
  assert.deepEqual(missingSeconds(addSeconds(two, minute)), []);
  assert.deepEqual(missingSeconds(addSeconds(two, answer([candle(127), candle(130)], 130.5))), [130_000], "one that was not over yet does not hold up the other");
  assert.deepEqual(missingSeconds(addSeconds(two, { ...minute, asked: 0 })), [130_000], "a second lost since keeps no other one waiting");
  assert.deepEqual(missingSeconds(addSeconds(followLive(two, page([candle(130), candle(131)])), minute)), []);
  assert.deepEqual(whole(addSeconds(two, minute)).candles.map(({ bucketStart }) => bucketStart / 1_000), [127, 128, 129, 130]);
  assert.deepEqual(whole(addSeconds(later, answer([full], 123))).candles.map(({ bucketStart, trades }) => [bucketStart / 1_000, trades > 1]), [[118, false], [119, false], [120, true], [121, false], [122, false]]);
});
