import assert from "node:assert/strict";
import test from "node:test";

import { APP_STEP_STATES } from "@blast/core/modules/social/contracts/app-orders.ts";
import { nextStep, orderStatus, stepNow, type StepEvent, type StepProgress } from "./machine.ts";

const step = (over: Partial<StepProgress> = {}): StepProgress => ({ step: 1, attempt: 1, kind: "buy", state: "waiting", reason: null, ...over });
const run = (from: StepProgress, ...events: StepEvent[]) =>
  events.reduce((at, event) => nextStep(at, event) ?? assert.fail(`${event.type} refused in ${at.state}`), from);

test("after an approval only the chain ends a step", () => {
  const events: StepEvent[] = [{ type: "built" }, { type: "refused", reason: "no_route" }, { type: "unsigned" }, { type: "cancelled" }, { type: "approved" }];
  for (const state of APP_STEP_STATES.filter((name) => name !== "waiting" && name !== "approve")) {
    for (const event of events) assert.equal(nextStep(step({ state }), event), null, `${event.type} in ${state}`);
  }
});

test("a finished step ignores every late event", () => {
  const events: StepEvent[] = [{ type: "unknown" }, { type: "landed", later: false }, { type: "arrived" }, { type: "refunded" }, { type: "rejected", reason: "expired" }];
  for (const state of ["done", "failed", "cancelled", "returned"] as const) {
    for (const event of events) assert.equal(nextStep(step({ kind: "move", state }), event), null, `${event.type} in ${state}`);
  }
});

test("a move that left its chain cannot fail, only arrive or come back", () => {
  const moving = run(step({ kind: "move" }), { type: "built" }, { type: "approved" }, { type: "landed", later: true });
  assert.equal(moving.state, "moving");
  assert.equal(nextStep(moving, { type: "rejected", reason: "expired" }), null);
  assert.equal(run(moving, { type: "arrived" }).state, "done");
  assert.deepEqual(run(moving, { type: "refunded" }), { ...moving, state: "returned", reason: "bridge_refund" });
});

const MOVE = step({ kind: "move", state: "done" });
const SECOND = step({ step: 2, kind: "move" });

test("the order's state follows its steps", () => {
  const cases: [string, Parameters<typeof orderStatus>[1], Partial<ReturnType<typeof orderStatus>>][] = [
    ["arrived, the buy is being built", [MOVE, step({ step: 2 })], { state: "bridging", final: false }],
    ["the buy waits for the phone", [MOVE, step({ step: 2, state: "approve" })], { state: "approve", final: false }],
    ["the first move never took money", [step({ kind: "move", state: "failed", reason: "expired" }), step({ step: 2 })], { state: "not_bridged", final: true, canRetry: false }],
    ["the second move failed", [MOVE, { ...SECOND, state: "failed", reason: "failed_on_chain" }, step({ step: 3 })], { state: "stopped_halfway", final: true, canRetry: false }],
    ["the second move came back", [MOVE, { ...SECOND, state: "returned", reason: "bridge_refund" }], { state: "stopped_halfway", final: true }],
    ["the only move came back", [step({ kind: "move", state: "returned", reason: "bridge_refund" })], { state: "returned", final: true }],
    ["bridged, not bought", [MOVE, step({ step: 2, state: "failed", reason: "price_changed" })], { state: "bridged_not_bought", reason: "price_changed", canRetry: true }],
    ["cancelled after the money arrived", [MOVE, step({ step: 2, state: "cancelled" })], { state: "bridged_not_bought", reason: "not_approved", canRetry: true }],
    ["cancelled before anything moved", [step({ state: "cancelled" })], { state: "cancelled", final: true, canRetry: false }],
    ["a retry opens the order again", [MOVE, step({ step: 2, state: "failed", reason: "expired" }), step({ step: 2, attempt: 2, state: "approve" })], { state: "approve", final: false, canRetry: false }],
    ["the retry bought", [MOVE, step({ step: 2, state: "failed", reason: "expired" }), step({ step: 2, attempt: 2, state: "done" })], { state: "bought", final: true }],
  ];
  for (const [name, steps, want] of cases) {
    const status = orderStatus("buy", steps);
    assert.deepEqual({ ...status, ...want }, status, name);
  }
  assert.equal(orderStatus("withdraw", [step({ kind: "send", state: "checking" })]).state, "checking");
  assert.equal(orderStatus("withdraw", [step({ kind: "send", state: "done" })]).state, "sent");
});

test("a take-back that ended holds nothing up", () => {
  const trade = step({ kind: "perp_trade", state: "done" });
  const back = step({ step: 3, kind: "perp_return" });
  for (const state of ["failed", "cancelled", "done"] as const) {
    const taken = step({ step: 2, kind: "perp_take_back", state });
    assert.equal(stepNow([trade, taken, back]), back, state);
    assert.equal(stepNow([{ ...trade, state: "moving" }, taken])?.kind, "perp_trade", state);
  }
  const taking = step({ step: 2, kind: "perp_take_back", state: "sent" });
  assert.equal(stepNow([{ ...trade, state: "moving" }, taking]), taking);
});
