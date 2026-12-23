import assert from "node:assert/strict";
import test from "node:test";

import { FEEL_FRESH_GESTURE_MS, FEEL_MONEY_EVENT_MS, FEEL_TAP_MIN_GAP_MS, FeelGate } from "./feel-gate.ts";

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

test("a finger dragged over a list taps at most once per 60 ms, and only taps are capped", () => {
  const { clock, gate } = rig();
  gate.gesture();
  let taps = 0;
  for (let n = 0; n < 20; n += 1) {
    clock.now = 1_000 + n * 10;
    if (gate.admit({ kind: "tap" })) taps += 1;
  }
  assert.equal(taps, 4, "0, 60, 120 and 180 ms");
  assert.equal(FEEL_TAP_MIN_GAP_MS, 60);
  assert.equal(gate.admit({ kind: "toggle", on: true }), true);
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
  gate.traded("0xd");
  assert.equal(gate.refusal({ kind: "buy" }, { id: "0xd" }), "repeat", "an order the market already played");
  assert.equal(gate.sounded("0xd"), false, "another fill of it can still be heard in the market");
  assert.equal(gate.refusal({ kind: "buy" }), "money-event");
  assert.equal(gate.admit({ kind: "error" }), true, "a different result is its own event");
  clock.now += FEEL_MONEY_EVENT_MS;
  assert.equal(gate.admit({ kind: "buy" }), true);
});

test("a sheet's own cue needs a gesture within a second; a trade's result does not", () => {
  const { clock, gate } = rig();
  gate.gesture();
  assert.equal(gate.refusal({ kind: "open" }, { fresh: true }), null);
  clock.now += FEEL_FRESH_GESTURE_MS + 1;
  assert.equal(gate.refusal({ kind: "open" }, { fresh: true }), "stale");
  assert.equal(gate.refusal({ kind: "buy" }), null);
});
