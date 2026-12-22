import assert from "node:assert/strict";
import test from "node:test";

import { countChanged } from "../apps/web/scripts/compare-pixels.mjs";

const picture = (width, height, paint = () => [20, 20, 20]) => ({ width, height, data: Buffer.from(Array.from({ length: width * height }, (_, i) => paint(i)).flat()) });

test("the same picture, or one an antialiased edge drifted in, has not changed", () => {
  assert.equal(countChanged(picture(4, 4), picture(4, 4)), 0);
  assert.equal(countChanged(picture(4, 4), picture(4, 4, () => [28, 20, 12])), 0);
});

test("one changed pixel counts, whichever channel carries it", () => {
  for (const colour of [[60, 20, 20], [20, 60, 20], [20, 20, 60]]) {
    assert.equal(countChanged(picture(4, 4), picture(4, 4, (i) => (i === 5 ? colour : [20, 20, 20]))), 1);
  }
});

test("a picture that grew has changed", () => {
  assert.equal(countChanged(picture(4, 4), picture(4, 5)), 20);
});
