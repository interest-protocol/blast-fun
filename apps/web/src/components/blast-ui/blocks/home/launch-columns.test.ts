import assert from "node:assert/strict";
import test from "node:test";

import { pickColumn, savedColumns } from "./launch-columns.ts";

const BLAST = ["new", "graduating", "graduated"] as const;

test("a picked list takes the column, and one already on the board trades places with it", () => {
  assert.deepEqual(pickColumn(BLAST, 1, "movers"), ["new", "movers", "graduated"]);
  assert.deepEqual(pickColumn(BLAST, 0, "graduated"), ["graduated", "graduating", "new"]);
  assert.deepEqual(pickColumn(BLAST, 2, "graduated"), BLAST);
});

test("picking the way back to Blast's order leaves nothing saved", () => {
  const moved = pickColumn(BLAST, 0, "positions");
  assert.deepEqual(savedColumns(moved), ["positions", "graduating", "graduated"]);
  assert.equal(savedColumns(pickColumn(moved, 0, "new")), null);
});
