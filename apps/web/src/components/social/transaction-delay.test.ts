import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { beforeTransaction, installTransactionDelay, transactionDelayEnabled, type DelayedTransaction } from "./transaction-delay.ts";

const { document, window } = installTestDom();

function install(t: TestContext, enabled: boolean | undefined) {
  const account = new AbortController();
  const shown: (DelayedTransaction | null)[] = [];
  const unavailable = t.mock.fn();
  const remove = installTransactionDelay(enabled, (request) => shown.push(request), unavailable, account.signal);
  t.after(remove);
  return { account, shown, unavailable, remove };
}

test("only explicit opt-in delays signing and off is synchronous", (t) => {
  assert.equal(transactionDelayEnabled({}), false);
  assert.equal(transactionDelayEnabled({ withdrawal_undo: false }), false);
  assert.equal(transactionDelayEnabled({ withdrawal_undo: true }), true);
  const { shown } = install(t, false);
  assert.equal(beforeTransaction("Swap"), true);
  assert.equal(beforeTransaction("Claim", AbortSignal.abort()), false);
  assert.deepEqual(shown, []);
});

test("unavailable account settings cannot silently bypass a saved delay", (t) => {
  const { unavailable } = install(t, undefined);
  assert.equal(beforeTransaction("Swap"), false);
  assert.equal(unavailable.mock.callCount(), 1);
});

test("only the current request can proceed and additional presses never queue", async (t) => {
  const { shown } = install(t, true);
  const first = beforeTransaction("Claim");
  assert.equal(beforeTransaction("Swap"), false);
  shown[0]!.cancel();
  assert.equal(await first, false);
  const second = beforeTransaction("Swap");
  shown[0]!.proceed();
  assert.equal(shown[2]!.action, "Swap");
  shown[2]!.proceed();
  assert.equal(await second, true);
  assert.equal(shown.at(-1), null);
});

for (const reason of ["abort", "account", "unmount", "hidden", "pagehide"] as const) {
  test(`cancel on ${reason} even if a stale timer fires`, async (t) => {
    const { shown, account, remove } = install(t, true);
    const press = new AbortController();
    const result = beforeTransaction("Bridge", press.signal);
    if (reason === "abort") press.abort();
    if (reason === "account") account.abort();
    if (reason === "unmount") remove();
    if (reason === "hidden") document.dispatchEvent(new window.Event("visibilitychange"));
    if (reason === "pagehide") window.dispatchEvent(new window.Event("pagehide"));
    shown[0]!.proceed();
    assert.equal(await result, false);
    assert.deepEqual(shown.slice(1), [null]);
  });
}
