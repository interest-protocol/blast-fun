import assert from "node:assert/strict";
import test from "node:test";

import { BALANCE_STALE_MS, shouldRereadBalances } from "./curve-trade-provider-model.ts";

const back = { visible: true, reading: false, settledAt: 0, now: BALANCE_STALE_MS };

test("a stale balance is re-read when the trader comes back", () => {
  assert.equal(shouldRereadBalances(back), true);
});

test("a read already on its way is not read again", () => {
  /* visibilitychange and focus arrive as a pair on return. Without this the second event starts a
     second read of the same balance, racing the first. */
  assert.equal(shouldRereadBalances({ ...back, reading: true }), false);
});

test("a balance read in the last five seconds is left alone", () => {
  /* The numbers are written out rather than derived from the constant, so that changing the window
     fails this test instead of silently redefining what stale means. Five seconds is what the
     shared wallet-balance helper uses for the same job on this rail. */
  assert.equal(BALANCE_STALE_MS, 5_000);
  assert.equal(shouldRereadBalances({ visible: true, reading: false, settledAt: 0, now: 4_999 }), false, "a balance under five seconds old was re-read");
  assert.equal(shouldRereadBalances({ visible: true, reading: false, settledAt: 0, now: 5_000 }), true, "a balance exactly five seconds old was not re-read");
  assert.equal(shouldRereadBalances({ visible: true, reading: false, settledAt: 10_000, now: 14_999 }), false, "the window is not measured from the last read");
});

test("a hidden tab reads nothing", () => {
  /* visibilitychange fires when the tab goes away as well as when it comes back. */
  assert.equal(shouldRereadBalances({ ...back, visible: false }), false);
});
