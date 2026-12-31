import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { failedWithdrawal, withdrawalStarts } from "./withdraw-toast.ts";

installTestDom();

// Astra, 2026-12-31: two that ended late shared one toast, so the second one's end took the first one's away.
test("withdrawals that end late have a toast each, and leave the newest one's alone", () => {
  const [first, second, newest] = [withdrawalStarts(false), withdrawalStarts(false), withdrawalStarts(false)];
  const refused = { status: "failed", message: "Withdrawals are paused.", digest: null } as const;
  const said = [first, second, newest].map((overtaken) => failedWithdrawal(refused, "1 SUI", null, overtaken()));
  assert.deepEqual(said.map(([title]) => title), ["Your earlier 1 SUI did not go through", "Your earlier 1 SUI did not go through", "Withdrawals are paused."]);
  assert.equal(new Set(said.map(([, { id }]) => id)).size, 3);
});

test("one whose send broke off is not said to have failed", () => {
  const overtaken = withdrawalStarts(false);
  withdrawalStarts(false);
  const [title, { sub }] = failedWithdrawal({ status: "pending", message: "Check your wallet before trying again." }, "1 SUI", null, overtaken());
  assert.deepEqual([title, sub], ["Your earlier 1 SUI is not confirmed", "Check your wallet before trying again."]);
});
