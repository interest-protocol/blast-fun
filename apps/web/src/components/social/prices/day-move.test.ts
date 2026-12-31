import assert from "node:assert/strict";
import test from "node:test";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { frameMove, leadingMove, measuredAt, periodMove, type Opening, type PeriodMove } from "./day-move.ts";
import type { ShownPrice } from "./shown-price.ts";

const PAGE = 1_000;
const TILES = -500;
const page = (answer: number, price = answer): PeriodMove => ({ bps: PAGE, answer, price });
const tiles = (answer: number, price = answer, bps: number | null = TILES): PeriodMove => ({ bps, answer, price });

// This fails if two days beside one price on screen count as measured at different prices: the older opening price could lead.
test("a day is measured at the price on screen, and without one at the server's own", () => {
  assert.equal(measuredAt({ close: { provenance: { checkpoint: 120 } } } as ShownPrice, 100), 120);
  assert.equal(measuredAt({ close: { provenance: { checkpoint: 90 } } } as ShownPrice, 100), 90);
  assert.equal(measuredAt(null, 100), 100);
});

// This fails if an older day shows once the header's time is over: each row is one mix that did, or could.
for (const [name, ours, read, leader] of [
  ["a frame newer than the read, both at the next trade", page(115, 120), tiles(110, 120), PAGE],
  ["a frame older than the read, both at an earlier trade", page(100, 90), tiles(110, 90), TILES],
  ["Home, not told in dollars, before a newer read", page(100), tiles(110), TILES],
  ["Home's price read after its page, and after the read in between", page(100, 102), tiles(101), PAGE],
  ["Home's price read after its page, before a newer trade", page(100, 102), tiles(101, 120), TILES],
  ["both at the same trade, the read's opening price newer", page(100, 120), tiles(110, 120), TILES],
  ["both at the same trade, the page's opening price newer", page(110, 120), tiles(100, 120), PAGE],
  ["both of one checkpoint", page(100), tiles(100), PAGE],
  ["a newer read without a figure", page(100), tiles(110, 110, null), null],
  ["a newer frame that cannot say it", { ...page(115, 120), bps: null }, tiles(110, 120), null],
  ["an older read without a figure", page(110), tiles(100, 100, null), PAGE],
] as const) test(`the day of ${name}`, () => assert.equal(leadingMove(ours, read)?.bps, leader));

const STEPS = [100, 101, 102, 103];
const since = (start: number) => STEPS.filter((at) => at >= start);
const pages = STEPS.flatMap((answer) => since(answer).map((price) => page(answer, price)));
const reads = [TILES, null].flatMap((bps) => STEPS.flatMap((answer) => since(answer).map((price) => tiles(answer, price, bps))));

function pageIsNewer(ours: PeriodMove, read: PeriodMove): boolean {
  return ours.price === read.price ? ours.answer >= read.answer : ours.price > read.price;
}

// This fails if any order of the two answers and their prices lets one lead that the other is newer than.
test("no day leads one that is newer, in any order of answers and prices", () => {
  const mixes = pages.flatMap((ours) => reads.map((read) => ({ ours, read })));
  assert.equal(mixes.length, 200);
  for (const { ours, read } of mixes) {
    assert.equal(leadingMove(ours, read), pageIsNewer(ours, read) ? ours : read, JSON.stringify({ ours, read }));
    assert.equal(leadingMove(undefined, read), read, "a page without a day never leads");
  }
  assert.equal(leadingMove(page(100), undefined)?.bps, PAGE);
  assert.equal(leadingMove(undefined, tiles(100))?.bps, TILES);
  assert.equal(leadingMove(undefined, undefined), undefined);
  assert.equal(leadingMove(page(100, 120), tiles(110, 120), page(105, 120))?.answer, 110, "an hour has three");
});

const HOUR = 3_600_000;
const NOW = 1_790_000_000_000;
const onScreen = (asOfMs: number, more: object = {}) => ({ usd: "1.03", rate: "1", asOfMs, close: { poolKey: "p", price: "1.03", provenance: { checkpoint: 120 }, ...more } }) as unknown as ShownPrice;
const opening = (more: Partial<Opening> = {}): Opening => ({ fromMs: NOW - HOUR, open: "1", bps: 200, usd: "1.02", answer: 110, price: 110, serves: () => true, beganMs: NOW - 9 * HOUR, ...more });
const before = (shown: ShownPrice | null) => periodMove(opening({ fromMs: NOW - HOUR - 60_000, open: "1.10", answer: 100, price: 100 }), shown);

// This fails if a read's state lets the older one's figure in, or hides it from a coin that is too young for any read to have more.
for (const [state, read, shown, figure] of [
  ["counts", opening(), onScreen(NOW), 300],
  ["has a move and no opening price", opening({ open: null }), onScreen(NOW), 300],
  ["has an opening price and no move", opening({ bps: null, usd: null }), onScreen(NOW), 300],
  ["has an opening price and no move, with no price on screen", opening({ bps: null }), null, 200],
  ["is too old", opening({ serves: () => false }), onScreen(NOW), null],
  ["is good for no price of now", opening({ serves: (at = 0) => at < NOW }), onScreen(NOW), null],
  ["began after a price that waits for proof", opening(), onScreen(NOW - HOUR - 1, { behindFence: true }), null],
  ["has nothing, of an older coin", opening({ open: null, bps: null }), onScreen(NOW), null],
  ["has nothing, of a coin of unknown age", opening({ open: null, bps: null, beganMs: null }), onScreen(NOW), null],
  ["has nothing, of a younger coin", opening({ open: null, bps: null, beganMs: NOW - HOUR + 1 }), onScreen(NOW), -636],
] as const) test(`the newest read ${state}`, () => {
  assert.equal(leadingMove(before(shown), periodMove(read, shown))?.bps, figure);
  assert.equal(leadingMove(periodMove(read, shown), before(shown))?.bps, figure, "in either order");
});

// The same for a frame of the stream, which has a move and no opening price.
for (const [state, changeBps, asOfMs, shown, figure] of [
  ["counts", 200, NOW, onScreen(NOW), 300], ["is too old", 200, NOW - 120_000, onScreen(NOW), null],
  ["began after a price that waits for proof", 200, NOW, onScreen(NOW - HOUR - 1, { behindFence: true }), null],
  ["has no move and began after a price that waits for proof", null, NOW, onScreen(NOW - HOUR - 1, { behindFence: true }), null],
  ["has no move, since nothing traded in the hour before the period", null, NOW, onScreen(NOW), -636],
] as const) test(`the newest frame ${state}`, () => {
  const stats = { checkpoint: 110, asOfMs, price: "1.02", quoteUsd: "1", poolKey: "p" } as LiveCoinStats;
  assert.equal(leadingMove(before(shown), frameMove(stats, changeBps, HOUR, shown, NOW))?.bps, figure);
});

test("of two answers of one checkpoint the one with a move leads", () => {
  const [good, none] = [periodMove(opening(), onScreen(NOW)), periodMove(opening({ serves: () => false }), onScreen(NOW))];
  assert.equal(leadingMove(none, good)?.bps, 300);
  assert.equal(leadingMove(good, none)?.bps, 300);
});
