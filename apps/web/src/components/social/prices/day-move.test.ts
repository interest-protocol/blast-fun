import assert from "node:assert/strict";
import test from "node:test";
import { leadingMove, measuredAt, type PeriodMove } from "./day-move.ts";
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
