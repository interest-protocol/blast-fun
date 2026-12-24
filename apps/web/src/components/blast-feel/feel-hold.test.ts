import assert from "node:assert/strict";
import test from "node:test";

import {
  canStartHold,
  FEEL_HOLD_AMOUNTS_USD,
  FEEL_HOLD_ARM_MS,
  FEEL_HOLD_CANCEL_PX,
  FEEL_HOLD_STEP_MS,
  holdAmountUsd,
  holdCancelled,
  nextHoldLevel,
} from "./feel-hold.ts";

/**
 * OA-23 / FEEL-LAYER.md §2: hold to blast. Every number here was read off the
 * gate in Chrome: the charge arming at 220 ms, stepping every 650 ms, stopping
 * at $500 with $860 of USDC, and cancelling past 40 px.
 */

test("the ladder, the thresholds and the cancel radius are the gate's", () => {
  assert.deepEqual(FEEL_HOLD_AMOUNTS_USD, [50, 100, 500, 1000]);
  assert.equal(FEEL_HOLD_ARM_MS, 220);
  assert.equal(FEEL_HOLD_STEP_MS, 650);
  assert.equal(FEEL_HOLD_CANCEL_PX, 40);
});

test("the charge climbs the ladder and never past the viewer's USDC", () => {
  // Measured with USDC 860: $50 at 220 ms, $100 at ~870 ms, $500 at ~1520 ms,
  // and still $500 at 3.6 s — $1,000 is never reached.
  const usdc = 860;
  assert.equal(nextHoldLevel(0, usdc), 1);
  assert.equal(nextHoldLevel(1, usdc), 2);
  assert.equal(nextHoldLevel(2, usdc), null, "$1,000 is more than $860");
  assert.deepEqual([0, 1, 2, 3].map((level) => holdAmountUsd(level)), [50, 100, 500, 1000]);
  // The whole ladder, for somebody who can afford it.
  assert.equal(nextHoldLevel(2, 1000), 3);
  assert.equal(nextHoldLevel(3, 1_000_000), null, "the ladder ends at $1,000");
});

test("a charge does not start at all below the first rung", () => {
  assert.equal(canStartHold(50), true);
  assert.equal(canStartHold(49.99), false, "the press stays a plain press");
  assert.equal(canStartHold(0), false);
  assert.equal(nextHoldLevel(0, 0), null);
});

test("the amount is clamped, so no level can read off the end of the ladder", () => {
  assert.equal(holdAmountUsd(-1), 50);
  assert.equal(holdAmountUsd(99), 1000);
  assert.equal(holdAmountUsd(1, [25, 75]), 75);
});

test("dragging more than 40 px calls the charge off; 40 px and under does not", () => {
  // Measured: still charging at 30 px, cancelled at 41 px.
  assert.equal(holdCancelled(30, 0), false);
  assert.equal(holdCancelled(40, 0), false, "exactly 40 px is still a hold");
  assert.equal(holdCancelled(41, 0), true);
  assert.equal(holdCancelled(0, -41), true, "in any direction");
  assert.equal(holdCancelled(29, 29), true, "the radius is the distance, not an axis");
  assert.equal(holdCancelled(28, 28), false);
});
