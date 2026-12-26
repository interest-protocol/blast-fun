import assert from "node:assert/strict";
import test from "node:test";

import { droppedBlocksOf } from "./home-lanes.ts";

const none = { windows: false, health: false, top25: false };
const top10Only = { top10_bps: "4000" };

test("dropped stat blocks: a top25_bps that fails alone counts as top25, never as health", () => {
  const health = { top10_bps: "4000", top25_bps: "555" };
  assert.deepEqual(droppedBlocksOf({ health }, { health: top10Only }), { ...none, top25: true });
  assert.deepEqual(droppedBlocksOf({ health }, { health }), none, "a kept top25_bps is no drop");
});

test("dropped stat blocks: an explicit null or an absent top25_bps is no drop", () => {
  assert.deepEqual(droppedBlocksOf({ health: { top25_bps: null } }, { health: { top25_bps: null } }), none);
  assert.deepEqual(droppedBlocksOf({ health: top10Only }, { health: top10Only }), none);
  assert.deepEqual(droppedBlocksOf({ health: null, windows: null }, { health: null }), none);
});

test("dropped stat blocks: a whole health block counts as health only; windows counts on its own", () => {
  assert.deepEqual(droppedBlocksOf({ health: { top25_bps: "x" } }, {}), { ...none, health: true });
  assert.deepEqual(droppedBlocksOf({ windows: {}, health: { top25_bps: "1" } }, { health: { top25_bps: "1" } }), { ...none, windows: true });
});
