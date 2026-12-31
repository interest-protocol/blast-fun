import assert from "node:assert/strict";
import test from "node:test";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { frameMove, leadingMove, periodMove, type Opening, type PeriodMove } from "./day-move.ts";
import type { ShownPrice } from "./shown-price.ts";

const move = (answer: number, bps: number | null): PeriodMove => ({ bps, answer });

// This fails if an older opening price leads a newer one, or an answer of the same checkpoint without a move hides one that has it.
test("the newest opening price leads, in any order of the answers", () => {
  const moves = [100, 101, 102].flatMap((answer) => [move(answer, answer), move(answer, null)]);
  const rank = ({ answer, bps }: PeriodMove) => 2 * answer + Number(bps !== null);
  for (const a of moves) for (const b of moves) for (const c of moves) {
    const lead = leadingMove(a, b, c)!;
    assert.equal(rank(lead), Math.max(rank(a), rank(b), rank(c)), JSON.stringify([a, b, c]));
  }
  const [first, second] = [move(100, 1), move(100, 2)];
  assert.equal(leadingMove(first, second), first, "of two alike the first named");
  assert.equal(leadingMove(undefined, second, undefined), second);
  assert.equal(leadingMove(undefined, undefined), undefined);
});

const HOUR = 3_600_000;
const NOW = 1_790_000_000_000;
const onScreen = (asOfMs: number, more: object = {}) => ({ usd: "1.03", rate: "1", asOfMs, close: { poolKey: "p", price: "1.03", provenance: { checkpoint: 120 }, ...more } }) as unknown as ShownPrice;
const opening = (more: Partial<Opening> = {}): Opening => ({ fromMs: NOW - HOUR, open: "1", bps: 200, usd: "1.02", answer: 110, serves: () => true, beganMs: NOW - 9 * HOUR, ...more });
const before = (shown: ShownPrice | null) => periodMove(opening({ fromMs: NOW - HOUR - 60_000, open: "1.10", answer: 100 }), shown);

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
  const stats = { checkpoint: 110, asOfMs, price: "1.02", quoteUsd: "1", poolKey: "p", windows: { "1h": { changeBps } } } as LiveCoinStats;
  assert.equal(leadingMove(before(shown), frameMove(stats, "1h", shown, NOW))?.bps, figure);
});

test("of two answers of one checkpoint the one with a move leads", () => {
  const [good, none] = [periodMove(opening(), onScreen(NOW)), periodMove(opening({ serves: () => false }), onScreen(NOW))];
  assert.equal(leadingMove(none, good)?.bps, 300);
  assert.equal(leadingMove(good, none)?.bps, 300);
});
