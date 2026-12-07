import assert from "node:assert/strict";
import test from "node:test";

import { clearWithdrawReceipt, duringWithdrawalBroadcast, reloadAfterWithdrawal, saveWithdrawReceipt } from "./withdraw-attempt.ts";

test("account replacement waits for the send and its memory-only receipt", async () => {
  const submitted = Promise.withResolvers<void>();
  let reloads = 0;
  const reload = () => { reloads += 1; };
  const send = duringWithdrawalBroadcast(async () => {
    await submitted.promise;
    // Storage is unavailable in this test. The digest stays in this tab.
    saveWithdrawReceipt("old-wallet", { requestId: "request", digest: "digest" });
  });
  reloadAfterWithdrawal(reload);
  reloadAfterWithdrawal(reload);
  assert.equal(reloads, 0);
  submitted.resolve();
  await send;
  assert.equal(reloads, 0);
  clearWithdrawReceipt("old-wallet");
  assert.equal(reloads, 1);
});

test("a completed broadcast releases the pending reload immediately when no receipt is at risk", async () => {
  const submitted = Promise.withResolvers<void>();
  let reloaded = false;
  const send = duringWithdrawalBroadcast(() => submitted.promise);
  reloadAfterWithdrawal(() => { reloaded = true; });
  assert.equal(reloaded, false);
  submitted.resolve();
  await send;
  assert.equal(reloaded, true);
});
