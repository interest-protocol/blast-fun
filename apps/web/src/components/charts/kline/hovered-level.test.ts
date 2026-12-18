import assert from "node:assert/strict";
import test from "node:test";
import { LEVEL_HOVER_REACH, nearestLevel } from "./hovered-level.ts";

test("a level's name shows only while the pointer is on its line", () => {
  const levels = [{ value: 10 }, { value: 20 }, { value: 30 }];
  const pixel = (value: number) => 400 - value * 10;
  assert.equal(nearestLevel(undefined, levels, pixel), null, "no pointer, no name");
  assert.equal(nearestLevel(203, levels, pixel), 20, "the nearest line wins");
  assert.equal(nearestLevel(200 + LEVEL_HOVER_REACH + 1, levels, pixel), null, "beyond the reach, none");
  assert.equal(nearestLevel(104, levels, pixel), 30);
  assert.equal(nearestLevel(150, [{ value: 25 }, { value: 26 }], pixel), 25, "a tie keeps the first");
});
