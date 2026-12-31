import assert from "node:assert/strict";
import test from "node:test";

import { figureOnTurn } from "./figure-slot.ts";

test("the figure depends on the turn alone, so every row shows the same measure", () => {
  assert.deepEqual([0, 1, 2, 3].map(figureOnTurn), ["volume", "holders", "volume", "holders"]);
});

test("a stopped or broken clock holds every row on volume", () => {
  for (const turn of [0, -1, Number.NaN]) assert.equal(figureOnTurn(turn), "volume");
});
