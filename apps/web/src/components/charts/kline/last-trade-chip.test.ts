import assert from "node:assert/strict";
import test from "node:test";
import { chipPlace, chipStart } from "./last-trade-chip.ts";

const REM = 16;

test("the chip stands over its candle, beside a line's name, or nowhere: never on the name", () => {
  const candle = { x: 300, y: 90 };
  assert.deepEqual(chipPlace(candle, null, REM), { x: "300px", attached: true, line: 28 });
  assert.deepEqual(chipPlace({ x: 300, y: 400 }, null, REM), { x: "300px", attached: true, line: 42 }, "its line has a longest");
  assert.deepEqual(chipPlace(null, null, REM), { x: "calc(100% - 5rem)", attached: false, line: 0 });
  assert.equal(chipPlace(candle, 316, REM)?.attached, true, "it ends exactly at the gap before the name");
  assert.deepEqual(chipPlace(candle, 315, REM), { x: "299px", attached: false, line: 0 }, "a px more and it moves beside");
  assert.equal(chipPlace({ x: 20, y: 90 }, 213, REM), null, "its least width would reach the name");
  assert.equal(chipPlace({ x: 20, y: 90 }, 214, REM)?.attached, true);
  assert.equal(chipPlace(null, 213, REM), null);
});

test("the chip's room follows the root font size, as its CSS does", () => {
  assert.equal(chipPlace(null, 250, REM)?.x, "234px");
  assert.equal(chipPlace(null, 250, 20), null, "13rem and its gap are 267.5 px there");
  assert.equal(chipPlace({ x: 300, y: 90 }, null, 20)?.line, 12.5);
});

test("the chip over a candle starts its width before it, so a name at the plot's left edge is met only when it reaches that far", () => {
  assert.equal(chipStart(100, REM), 0);
  assert.equal(chipStart(300, REM), 300 - 12.75 * REM);
});
