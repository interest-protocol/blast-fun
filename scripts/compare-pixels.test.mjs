import assert from "node:assert/strict";
import test from "node:test";

import { countChanged } from "../apps/web/scripts/compare-pixels.mjs";

const picture = (width, height, paint = () => [20, 20, 20]) => ({ width, height, data: Buffer.from(Array.from({ length: width * height }, (_, i) => paint(i)).flat()) });

test("the same picture, or one whose paint rounded differently, has not changed", () => {
  assert.equal(countChanged(picture(4, 4), picture(4, 4)), 0);
  assert.equal(countChanged(picture(4, 4), picture(4, 4, () => [22, 20, 18])), 0);
});

test("a card that turned into the next surface has changed, in the dark theme and in the light one", () => {
  for (const [card, raised] of [[[0x12, 0x12, 0x17], [0x18, 0x18, 0x1e]], [[0xff, 0xff, 0xff], [0xfa, 0xfa, 0xfb]]]) {
    assert.equal(countChanged(picture(4, 4, () => card), picture(4, 4, () => raised)), 16);
  }
});

test("one changed pixel counts, whichever channel carries it", () => {
  for (const colour of [[60, 20, 20], [20, 60, 20], [20, 20, 60]]) {
    assert.equal(countChanged(picture(4, 4), picture(4, 4, (i) => (i === 5 ? colour : [20, 20, 20]))), 1);
  }
});

test("a picture that grew has changed", () => {
  assert.equal(countChanged(picture(4, 4), picture(4, 5)), 20);
});
