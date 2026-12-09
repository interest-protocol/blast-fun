import assert from "node:assert/strict";
import test from "node:test";

import { editHolderShare, isCurrentFeeAction, sameFeeSplit, splitShare, type FeeSplit } from "./pool-fee-split.ts";

const launchSplit: FeeSplit = {
  routes: [
    { destination: { kind: "Owner" }, bps: 5000n },
    { destination: { kind: "HolderRewards" }, bps: 5000n },
  ],
};

test("a zero holder share sends all of the post-protocol fees to the creator", () => {
  const next = editHolderShare(launchSplit, "0");
  assert.deepEqual(next, { routes: [{ destination: { kind: "Owner" }, bps: 10_000n }] });
  assert.equal(splitShare(next!, "HolderRewards"), 0n);
  assert.deepEqual(editHolderShare(next!, "50"), launchSplit);
});

test("fee changes preserve custom routes and accept exact decimals within the editable share", () => {
  const autoLp = { destination: { kind: "AutoLp" as const }, bps: 1200n };
  const burn = { destination: { kind: "Burn" as const }, bps: 1300n };
  const current: FeeSplit = {
    routes: [autoLp, { destination: { kind: "Owner" }, bps: 6000n }, burn, { destination: { kind: "HolderRewards" }, bps: 1500n }],
  };
  const next = editHolderShare(current, "21.34");
  assert.ok(next);
  assert.deepEqual(next.routes, [autoLp, { destination: { kind: "Owner" }, bps: 5366n }, burn, { destination: { kind: "HolderRewards" }, bps: 2134n }]);
  assert.equal(sameFeeSplit(current, next), false);
  assert.equal(sameFeeSplit(current, editHolderShare(current, "15.00")!), true);
  assert.equal(editHolderShare(current, "75.01"), null);
  assert.equal(editHolderShare(current, "0.001"), null);
  assert.equal(editHolderShare(current, "-1"), null);
  assert.equal(editHolderShare(current, ""), null);
});

test("approval is stale once the split or scheduled proposal changes", () => {
  const next = editHolderShare(launchSplit, "0")!;
  const pending = { value: next, ready_at_ms: 100n, delay_ms: 50n };
  const unscheduled = { feeSplit: launchSplit, pendingFeeSplit: null };
  const scheduled = { ...unscheduled, pendingFeeSplit: pending };
  assert.equal(isCurrentFeeAction(unscheduled, { kind: "schedule", current: launchSplit, next }), true);
  assert.equal(isCurrentFeeAction(scheduled, { kind: "schedule", current: launchSplit, next }), false);
  assert.equal(isCurrentFeeAction({ ...unscheduled, feeSplit: next }, { kind: "schedule", current: launchSplit, next }), false);
  for (const kind of ["apply", "cancel"] as const) {
    assert.equal(isCurrentFeeAction(scheduled, { kind, pending }), true);
    assert.equal(isCurrentFeeAction(unscheduled, { kind, pending }), false);
    assert.equal(isCurrentFeeAction(scheduled, { kind, pending: { ...pending, ready_at_ms: 101n } }), false);
    assert.equal(isCurrentFeeAction(scheduled, { kind, pending: { ...pending, value: launchSplit } }), false);
  }
});
