import { test } from "node:test";
import assert from "node:assert/strict";
import { coinSummary, developerRole, nextRelease, payable, timing, type DirectoryRow } from "./directory.ts";

const row: DirectoryRow = {
  schedule_id: "id", coin_type: "0x2::sui::SUI", coin_symbol: "SUI", coin_name: "Sui", coin_icon_url: null,
  created_timestamp_ms: null, created_digest: null, coin_decimals: 9, indexed: true, status: "active",
  creator: "alice", developer: "alice", beneficiary: "bob", cancel_cap_id: null, refund_recipient: null,
  total: "100", released: "15", refunded: "0",
  terms: { kind: "linear", start_ms: "0", period_ms: "1000", periods: "10", cliff_ms: "2500" },
};

test("a release is payable only to the active recipient after cliff catch-up", () => {
  assert.equal(nextRelease({ ...row, released: "0" }, 2000n), 2500n);
  assert.equal(coinSummary([row], 2000n), null, "an indexed release ahead of browser time is not a zero balance");
  assert.equal(payable(row, "bob", 2499n), false);
  assert.equal(payable(row, "bob", 2500n), true);
  assert.equal(payable(row, "alice", 2500n), false);
  assert.equal(payable(row, null, 2500n), false);
  assert.equal(nextRelease({ ...row, total: "1", released: "0" }, 2500n), 10000n);
  assert.equal(timing(row, 10000n), "Fully unlocked");
});

test("coin totals exclude refunds and separate liquid claims from locked principal", () => {
  const canceled = { ...row, status: "canceled" as const, refunded: "85", developer: "bob" };
  assert.equal(payable(canceled, "bob", 3000n), false);
  assert.deepEqual(coinSummary([row, canceled], 3000n), { locked: 70n, ready: 15n, made: true, receives: false });
  assert.equal(coinSummary([row, { ...row, coin_type: "other" }], 3000n), null);
  assert.equal(coinSummary([row, { ...row, coin_decimals: 6 }], 3000n), null);
  assert.equal(coinSummary([], 0n), null);
});

test("only the indexed creator identifies the developer, with separate roles", () => {
  assert.equal(developerRole(row), "Dev created");
  assert.equal(developerRole({ ...row, developer: "bob" }), "Dev receives");
  assert.equal(developerRole({ ...row, beneficiary: "alice" }), "Dev created and receives");
  assert.equal(developerRole({ ...row, developer: null }), null);
});

test("a drained continuous schedule wakes when the next atom accrues", () => {
  const continuous = { ...row, terms: { kind: "linear" as const, start_ms: "0", period_ms: "1", periods: "10000", cliff_ms: "0" } };
  assert.equal(nextRelease(continuous, 1500n), 1600n);
  assert.equal(payable(continuous, "bob", 1600n), true);
  assert.equal(nextRelease(continuous, 1600n), 10000n);
});
