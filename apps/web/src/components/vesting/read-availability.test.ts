import assert from "node:assert/strict";
import test from "node:test";
import { retryVestingRead, VestingCapabilityUnavailable } from "./read-availability";

test("unavailable capabilities do not promise immediate recovery while transient reads get bounded retries", () => {
  const unavailable = new VestingCapabilityUnavailable("History is not ready yet.", "vesting_index_unavailable");
  assert.equal(retryVestingRead(0, unavailable), false);
  assert.equal(retryVestingRead(0, new Error("Offline")), true);
  assert.equal(retryVestingRead(2, new Error("Offline")), false);
});

test("the error carries its refusal reason as the code every screen shows", () => {
  for (const code of ["vesting_index_unavailable", "vesting_authority_unavailable"] as const) {
    const error = new VestingCapabilityUnavailable("History is not ready yet.", code);
    assert.equal(error.message, `History is not ready yet. Code: ${code}.`);
  }
});
