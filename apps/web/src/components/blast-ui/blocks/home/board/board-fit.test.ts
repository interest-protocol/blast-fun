import assert from "node:assert/strict";
import test from "node:test";

import { squareFit, textWidth, type SquareWords } from "./board-fit.ts";

const CAT: SquareWords = { symbol: "CAT", cap: "$1.2M", change: "+12%", own: null, gain: null, graduated: false };
const MINE: SquareWords = { ...CAT, own: "$1,240", gain: "+340%" };
const LONG: SquareWords = { ...MINE, symbol: "WWWWWWWWWWWW", graduated: true };
/** Every shape the layout makes: from the smallest square up, never longer than about 2.5 times its width. */
const SHAPES = [72, 90, 120, 170, 260, 420, 700].flatMap((w) => [.4, .7, 1, 1.4, 2.5].map((ratio) => [w, w / ratio] as const)).filter(([, h]) => h >= 72);

/** What is drawn on a square: how tall all of it is and how wide its ticker, beside the room for each. */
function drawn(w: number, h: number, words: SquareWords) {
  const { cap, flat, gap, marked, own, pad, picture, showsCap, symbol } = squareFit(w, h, words);
  const lines = symbol * 1.14 + Number(showsCap) * cap * 1.36 + Number(words.own !== null) * own * 1.36;
  const across = w - 2 * pad;
  return {
    symbol, smallest: Math.min(symbol, cap, own),
    tall: flat ? Math.max(lines, picture) : lines + gap + picture, height: h - 2 * pad,
    wide: (textWidth(words.symbol) + Number(marked) * 1.24) * symbol, width: flat ? across * .56 : across,
  };
}

test("what a square says stays inside it, whatever its shape and its words", () => {
  for (const words of [CAT, MINE, LONG]) {
    for (const [w, h] of SHAPES) {
      const { height, smallest, symbol, tall, wide, width } = drawn(w, h, words);
      const name = `${words.symbol}, ${words.own}, ${w} × ${h.toFixed(0)}`;
      assert.ok(tall <= height + .5, `${name}: too tall`);
      // At its smallest size a long ticker ends in dots.
      assert.ok(symbol === 12 || wide <= width, `${name}: the ticker is too wide`);
      assert.ok(smallest >= 12, `${name}: too small to read`);
    }
  }
});

test("on a small square what you hold goes before the market cap, and the picture keeps its room", () => {
  const small = squareFit(80, 80, MINE);
  assert.deepEqual([small.showsCap, small.picture > 0], [false, true]);
  assert.equal(squareFit(80, 80, CAT).showsCap, true);
  assert.equal(squareFit(260, 260, MINE).showsCap, true);
  const curve = { ...CAT, cap: "Liq $13.4K" };
  assert.deepEqual([72, 100].map((side) => squareFit(side, side, curve).showsCap), [false, true], "never half a figure");
});

test("only a square with the room says what your trade does, in the place of its figures", () => {
  assert.deepEqual([72, 120, 170].map((side) => squareFit(side, side, CAT).says), [false, false, true]);
  assert.equal(squareFit(170, 170, { ...CAT, cap: null }).says, false, "no figure to take the place of");
  assert.equal(squareFit(170, 170, { ...MINE, cap: null }).says, true);
});

test("a short ticker is bigger than a long one, and a change gets shorter before it is cut", () => {
  assert.ok(squareFit(170, 170, CAT).symbol > squareFit(170, 170, LONG).symbol);
  assert.deepEqual([240, 90, 72].map((side) => squareFit(side, side, { ...CAT, cap: "$123.4K", change: "+1,240%" }).change), ["text", "arrow", "none"]);
});
