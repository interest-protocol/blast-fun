import assert from "node:assert/strict";
import test from "node:test";

import { BALANCE_FRESH_MS, shouldRefreshOnFocus } from "./curve-trade-provider-model.ts";

/* Every phase the action machine can be in, so a new one cannot be added without this test seeing it. */
const ALL_PHASES = [
  "ambiguous", "blocked", "choosing-signer", "connecting", "editing",
  "failed", "preflighting", "reconciling", "rejected", "review", "signing", "succeeded",
] as const;
const IN_FLIGHT = ["connecting", "preflighting", "signing", "reconciling", "ambiguous"] as const;

const stale = { visible: true, wallet: true, settledAt: 0, now: BALANCE_FRESH_MS, phases: ["editing", "editing"] };

test("a stale balance is re-read when the trader comes back", () => {
  assert.equal(shouldRefreshOnFocus(stale), true);
});

test("a trade in flight is never re-read under", () => {
  /* The wallet popup closing is itself a focus event, so this is the common case, not the rare one:
     a fresh curve read would move the quote under a trade being signed. */
  for (const phase of IN_FLIGHT) {
    assert.equal(shouldRefreshOnFocus({ ...stale, phases: ["editing", phase] }), false, `${phase} on the sell side was refreshed under`);
    assert.equal(shouldRefreshOnFocus({ ...stale, phases: [phase, "editing"] }), false, `${phase} on the buy side was refreshed under`);
  }
});

test("a quote the trader is deciding on is left alone", () => {
  /* review and blocked both show a number the trader is reading, and refresh() already fires on
     entering either, so re-reading here would move it under them for no gain. */
  for (const phase of ["review", "blocked", "choosing-signer"]) {
    assert.equal(shouldRefreshOnFocus({ ...stale, phases: [phase, "editing"] }), false, `${phase} was refreshed under`);
  }
});

test("a finished trade is refreshable", () => {
  for (const phase of ["succeeded", "failed", "rejected"]) {
    assert.equal(shouldRefreshOnFocus({ ...stale, phases: [phase, "editing"] }), true, `${phase} blocked a refresh`);
  }
});

test("every phase is either refreshable or not, deliberately", () => {
  /* Guards against a phase being added to the machine and silently inheriting a refresh. The
     refreshable set is the short one; if this count changes, the new phase needs a decision. */
  const refreshable = ALL_PHASES.filter((phase) => shouldRefreshOnFocus({ ...stale, phases: [phase, phase] }));
  assert.deepEqual([...refreshable].sort(), ["editing", "failed", "rejected", "succeeded"]);
});

test("a fresh read is not re-read", () => {
  assert.equal(shouldRefreshOnFocus({ ...stale, now: BALANCE_FRESH_MS - 1 }), false, "flicking between tabs re-read a fresh balance");
  assert.equal(shouldRefreshOnFocus({ ...stale, now: BALANCE_FRESH_MS }), true, "the throttle boundary itself did not re-read");
});

test("a hidden tab and a signed-out visitor read nothing", () => {
  /* visibilitychange fires when the tab goes away too, and a visitor with no wallet has no balance. */
  assert.equal(shouldRefreshOnFocus({ ...stale, visible: false }), false);
  assert.equal(shouldRefreshOnFocus({ ...stale, wallet: false }), false);
});
