import assert from "node:assert/strict";
import test from "node:test";
import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { fundingState, refundsBackers, teamUnlockState } from "@blast/core/modules/presale/presentation.ts";

const base = fixtureDetail("mrdn");
const amount = (raised: string, target = "50000000000000") => ({
  ...base, presale: { ...base.presale, raised_atoms: raised, target_atoms: target, fill_bps: 10000 },
});

test("funding classification uses exact atoms, independently of the rounded fill", () => {
  for (const [raised, relationship, percentage, label] of [
    ["0", "below", "0%", "0% of target"],
    ["25000000000000", "below", "50%", "50% of target"],
    ["49999999999999", "below", "99.99%", "99.99% of target"],
    ["50000000000000", "reached", "100%", "Target reached"],
    ["50000000000001", "oversubscribed", ">100%", "Oversubscribed"],
    ["50030000000000", "oversubscribed", "100.06%", "Oversubscribed"],
    ["250000000000000", "oversubscribed", "500%", "Oversubscribed"],
  ]) {
    const state = fundingState(amount(raised), FIXTURE_NOW);
    assert.equal(state.relationship, relationship);
    assert.equal(state.percentage, percentage);
    assert.equal(state.label, label);
    assert.equal(state.participation, "Commitments open");
  }
  assert.equal(fundingState(amount("18446744073709551615", "18446744073709551614"), FIXTURE_NOW).relationship, "oversubscribed");
});

test("the model and lifecycle stay distinct; deadlines close stale open reads", () => {
  const sale = amount("50030000000000");
  for (const hard_cap of [true, null]) {
    const state = fundingState({ ...sale, terms: { ...sale.terms!, hard_cap } }, FIXTURE_NOW);
    assert.equal(state.oversubscription, false);
    assert.equal(state.participation, "Check commitment availability");
  }
  assert.equal(fundingState({ ...sale, terms: null }, FIXTURE_NOW).oversubscription, false);
  const capped = (raised: string, hard_cap_from_ms: number) => fundingState({ ...amount(raised), terms: { ...sale.terms!, hard_cap: true, hard_cap_from_ms } }, FIXTURE_NOW).participation;
  assert.deepEqual([capped("50000000000000", FIXTURE_NOW), capped("49999999999999", FIXTURE_NOW), capped("50000000000000", FIXTURE_NOW + 1)], ["Raise is full", "Commitments open", "Commitments open"]);
  for (const phase of ["closed", "funded", "trading", "cancelled", "pending"] as const) {
    const state = fundingState({ ...sale, presale: { ...sale.presale, phase } }, FIXTURE_NOW);
    assert.equal(state.open, false);
    assert.notEqual(state.participation, "Commitments open");
  }
  assert.equal(fundingState(sale, sale.presale.end_ms).participation, "Closed");
  assert.equal(fundingState(amount("0", "0"), FIXTURE_NOW).relationship, "unknown");
});

test("team unlock states never substitute the aggregate schedule or failed reads for pending", () => {
  assert.equal(teamUnlockState(base).kind, "configured");
  const missing = { ...base, team_vesting: null, terms: { ...base.terms!, supply: { ...base.terms!.supply, recipients: base.terms!.supply.recipients.map((recipient) => ({ ...recipient, vesting: null })) } } };
  assert.equal(teamUnlockState({ ...base, team_vesting: null }).kind, "unavailable", "ambiguous existing schedules are not pending");
  assert.equal(teamUnlockState(missing).kind, "pending");
  assert.equal(teamUnlockState({ ...missing, terms: null }).kind, "unavailable");
  assert.equal(teamUnlockState(missing, "loading").kind, "loading");
  assert.equal(teamUnlockState(missing, "error").kind, "error");
  assert.equal(teamUnlockState({ ...missing, presale: { ...missing.presale, phase: "trading" } }).kind, "unavailable");
  assert.equal(teamUnlockState({ ...missing, terms: { ...base.terms!, supply: { ...base.terms!.supply, recipients: [] } } }).kind, "none");
  assert.equal(teamUnlockState({ ...missing, presale: { ...missing.presale, phase: "cancelled" } }).kind, "cancelled");
  const planned = (...locks: readonly unknown[]) => teamUnlockState({ ...missing, terms: { ...base.terms!, supply: { ...base.terms!.supply, recipients: locks.map((lock) => ({ address: "0x7e", bps: 1, amount: "1", vesting: null, ...(lock !== undefined && { lock }) })) } } } as typeof missing);
  const lock = { cliff_ms: "1000", duration_ms: "5000" };
  assert.deepEqual(planned(lock, lock), { kind: "configured", durationMs: 5_000, cliffMs: 1_000 }, "the lock set at creation is known before launch");
  assert.deepEqual([planned(null).kind, planned(lock, null).kind, planned(lock, undefined).kind], ["unlocked", "mixed", "pending"]);
  const burned = (...recipients: readonly unknown[]) => teamUnlockState({ ...missing, terms: { ...base.terms!, supply: { ...base.terms!.supply, recipients: [...recipients, { address: "0xdead", bps: 1, amount: "1", vesting: null, lock: null }] } } } as never).kind;
  assert.deepEqual([burned({ address: "0x7e", bps: 1, amount: "1", vesting: null, lock }), burned()], ["configured", "none"], "a share sent to the burn address is not the team's");
  const zeroLength = { start_ms: FIXTURE_NOW, cliff_end_ms: FIXTURE_NOW, end_ms: FIXTURE_NOW };
  assert.equal(teamUnlockState({ ...missing, team_vesting: zeroLength }).kind, "unavailable");
});

// Fails if a sale that missed its target is still judged on a launch it will not have, or one that made it loses its launch while it settles.
test("a sale refunds its backers once it is cancelled or ends below its target", () => {
  const refunds = (phase: "pending" | "open" | "closed" | "funded" | "cancelled", raised: string, nowMs = 10) => refundsBackers({ phase, end_ms: 10, raised_atoms: raised, target_atoms: "100" }, nowMs);
  assert.deepEqual([refunds("open", "99"), refunds("closed", "99"), refunds("cancelled", "100")], [true, true, true]);
  assert.deepEqual([refunds("open", "99", 9), refunds("open", "100"), refunds("closed", "100"), refunds("funded", "100"), refunds("pending", "0")], [false, false, false, false, false]);
});
