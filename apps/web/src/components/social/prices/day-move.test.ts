import assert from "node:assert/strict";
import test from "node:test";
import type { ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { frameMeasuredWith, leadingDay, type DayMove } from "./day-move.ts";

const PAGE = 1_000;
const TILES = -500;
const page = (answer: number, price = answer, seen?: number): DayMove => ({ bps: PAGE, answer, price, seen });
const tiles = (answer: number, price = answer, bps: number | null = TILES): DayMove => ({ bps, answer, price });
const frame = { checkpoint: 100, price: "2", poolKey: "bluefin:0x1" } as LiveCoinStats;
const shown = (checkpoint: number | null, price: string, cursor: string | null = null, poolKey = frame.poolKey) =>
  ({ provenance: { checkpoint }, price, cursor, poolKey }) as unknown as ChartPriceUpdate;

// This fails if a frame counts as measured at a price that did not change its move.
for (const [name, price, measured] of [
  ["no price", null, { answer: 100, price: 100 }],
  ["an older price", shown(99, "3"), { answer: 100, price: 100 }],
  ["a price without a checkpoint", shown(null, "3"), { answer: 100, price: 100 }],
  ["a newer price", shown(120, "3"), { answer: 100, price: 120 }],
  ["a trade at the same price", shown(120, "2", "120:0:0:0"), { answer: 100, price: 120 }],
  ["the same price read again", shown(120, "2"), { answer: 100, price: 100, seen: 120 }],
  ["the same price of another pool", shown(120, "2", "120:0:0:0", "bluefin:0x2"), { answer: 100, price: 100 }],
] as const) test(`a frame's move beside ${name}`, () => assert.deepEqual(frameMeasuredWith(frame, price), measured));

// This fails if an older day shows once the header's time is over: each row is one mix that did, or could.
for (const [name, ours, read, leader] of [
  ["a frame whose price is only read again, an unpriced newer read", page(100, 100, 120), tiles(110), TILES],
  ["the same, with the newer read at that price", page(100, 100, 120), tiles(110, 120), TILES],
  ["a frame newer than the read, its price read again since", page(115, 115, 120), tiles(110, 120), PAGE],
  ["an older frame at a trade's price, a read that has none in dollars", page(100, 120), tiles(110), PAGE],
  ["Home, not told in dollars, before a newer read", page(100), tiles(110), TILES],
  ["Home, not told in dollars, before a newer read at a trade's price", page(100), tiles(110, 120), TILES],
  ["Home's price read after its page, and after the read in between", page(100, 102), tiles(101), PAGE],
  ["Home's price read after its page, before a newer trade", page(100, 102), tiles(101, 120), TILES],
  ["both at the same trade, the read's opening price newer", page(100, 120), tiles(110, 120), TILES],
  ["both at the same trade, the page's opening price newer", page(110, 120), tiles(100, 120), PAGE],
  ["both of one checkpoint", page(100), tiles(100), PAGE],
  ["a newer read without a figure", page(100), tiles(110, 110, null), null],
  ["an older read without a figure", page(110), tiles(100, 100, null), PAGE],
] as const) test(`the day of ${name}`, () => assert.equal(leadingDay(ours, read)?.bps, leader));

const STEPS = [100, 101, 102, 103];
const since = (start: number) => STEPS.filter((at) => at >= start);
const pages = STEPS.flatMap((answer) => since(answer).flatMap((price) => since(price).map((seen) => page(answer, price, seen))));
const reads = [TILES, null].flatMap((bps) => STEPS.flatMap((answer) => since(answer).map((price) => tiles(answer, price, bps))));

function pageIsNewer(ours: DayMove, read: DayMove): boolean {
  const samePrice = ours.price <= read.price && read.price <= (ours.seen ?? ours.price);
  return samePrice ? ours.answer >= read.answer : ours.price > read.price;
}

// This fails if any order of the two answers and their prices lets one lead that the other is newer than.
test("no day leads one that is newer, in any order of answers and prices", () => {
  const mixes = pages.flatMap((ours) => reads.map((read) => ({ ours, read })));
  assert.equal(mixes.length, 400);
  for (const { ours, read } of mixes) {
    assert.equal(leadingDay(ours, read), pageIsNewer(ours, read) ? ours : read, JSON.stringify({ ours, read }));
    assert.equal(leadingDay({ ...ours, bps: undefined }, read), read, "a page without a day never leads");
  }
  assert.equal(leadingDay(page(100), undefined)?.bps, PAGE);
  assert.equal(leadingDay(undefined, tiles(100))?.bps, TILES);
  assert.equal(leadingDay(undefined, undefined), undefined);
});
