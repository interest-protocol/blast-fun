import assert from "node:assert/strict";
import test from "node:test";
import { pageItems } from "#web/components/blast-ui/pager-model.ts";

test("the pager draws every page up to seven, then the ends and the current page's neighbours with gaps", () => {
  assert.deepEqual(pageItems(1, 1), [1]);
  assert.deepEqual(pageItems(3, 7), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(pageItems(1, 12), [1, 2, 3, 4, null, 12]);
  assert.deepEqual(pageItems(6, 12), [1, null, 5, 6, 7, null, 12]);
  assert.deepEqual(pageItems(12, 12), [1, null, 9, 10, 11, 12]);
  assert.deepEqual(pageItems(2, 12), [1, 2, 3, 4, null, 12]);
});
