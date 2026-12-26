import assert from "node:assert/strict";
import test from "node:test";

import { FEEL_MONEY_EVENT_MS, FeelGate } from "./feel-gate.ts";

function rig() {
  const clock = { now: 1_000, visible: true };
  return { clock, gate: new FeelGate(() => clock.now, () => clock.visible) };
}

test("nothing sounds before the first gesture, or while the page is hidden", () => {
  const { clock, gate } = rig();
  assert.equal(gate.refusal({ kind: "land" }), "no-gesture");
  gate.gesture();
  clock.visible = false;
  assert.equal(gate.refusal({ kind: "land" }), "hidden");
  clock.visible = true;
  assert.equal(gate.admit({ kind: "land" }), true);
});

test("one result sounds once: by its digest for good, and within 300 ms without one", () => {
  const { clock, gate } = rig();
  gate.gesture();
  assert.equal(gate.admit({ kind: "buy" }, { id: "0xa" }), true);
  clock.now += 60_000;
  assert.equal(gate.refusal({ kind: "buy" }, { id: "0xa" }), "repeat", "the same toast shown again, much later");
  assert.equal(gate.admit({ kind: "buy" }, { id: "0xb" }), true);
  assert.equal(gate.admit({ kind: "buy" }, { id: "0xc" }), true, "two buys that confirm together are two results");
  assert.deepEqual([gate.sounded("0xc"), gate.sounded("0xd")], [true, false]);
  assert.equal(gate.refusal({ kind: "buy" }), "money-event");
  assert.equal(gate.admit({ kind: "error" }), true, "a different result is its own event");
  clock.now += FEEL_MONEY_EVENT_MS;
  assert.equal(gate.admit({ kind: "buy" }), true);
});
