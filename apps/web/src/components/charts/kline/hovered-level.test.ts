import assert from "node:assert/strict";
import test from "node:test";
import { levelHoverReach, nearestLevel } from "./hovered-level.ts";

const pixel = (value: number) => 400 - value * 10;

test("a level's name shows only while the pointer is on its line", () => {
  const levels = [{ value: 10 }, { value: 20 }, { value: 30 }];
  const mouse = levelHoverReach(false);
  assert.equal(nearestLevel(undefined, levels, pixel, mouse), null, "pointer left or finger lifted: no name");
  assert.equal(nearestLevel(null, levels, pixel, mouse), null);
  assert.equal(nearestLevel(203, levels, pixel, mouse), 20, "the nearest line wins");
  assert.equal(nearestLevel(200 + mouse + 1, levels, pixel, mouse), null, "beyond a mouse's reach, none");
  assert.equal(nearestLevel(200 + mouse + 1, levels, pixel, levelHoverReach(true)), 20, "a finger reaches further");
  assert.equal(nearestLevel(150, [{ value: 25 }, { value: 26 }], pixel, mouse), 25, "a tie keeps the first");
});

test("a hidden or dimmed level never takes the name from a visible line", () => {
  const levels = [{ value: 20, dim: true }, { value: 20.5 }, { value: 19.9, hideLine: true }];
  assert.equal(nearestLevel(200, levels, pixel, levelHoverReach(false)), 20.5);
});
