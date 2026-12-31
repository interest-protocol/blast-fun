import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { clearWithdrawReceipt, duringWithdrawalBroadcast, endWithdrawal, readWithdrawReceipt, reloadAfterWithdrawal, rememberWithdrawDigest, saveWithdrawReceipt, sendOnce, withdrawAttempt } from "./withdraw-attempt.ts";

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

test("a memory-only receipt remains recoverable on another route after switching back to its wallet", async (t) => {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("", { url: "https://blast.test/launch#review" });
  const returned = new JSDOM("", { url: "https://blast.test/portfolio", cookieJar: dom.cookieJar });
  for (const page of [dom, returned]) {
    for (const storage of ["localStorage", "sessionStorage"]) Object.defineProperty(page.window, storage, { get() { throw new Error("Storage is disabled"); } });
  }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  t.after(() => {
    dom.window.close();
    returned.window.close();
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const key = "source-account|withdrawal";
  const receipt = { requestId: "request", digest: "11111111111111111111111111111111", reservation: { id: "6f1a5c2e-1111-4222-8333-944445555666", sendByMs: 1_798_106_400_000 } };
  saveWithdrawReceipt(key, receipt);
  assert.match(document.cookie, /__Host-blast_withdraw_/, "kept at once: the trader may refresh the page");
  let reloaded = false;
  reloadAfterWithdrawal(() => { reloaded = true; });
  assert.ok(reloaded);
  Object.assign(globalThis, { window: returned.window, document: returned.window.document });
  const path = "./withdraw-attempt.ts?fresh-document";
  const fresh: typeof import("./withdraw-attempt.ts") = await import(path);
  assert.deepEqual(fresh.readWithdrawReceipt(key), receipt);
  assert.equal(fresh.readWithdrawReceipt("replacement-account|withdrawal"), null);
  fresh.clearWithdrawReceipt(key);
  assert.equal(fresh.readWithdrawReceipt(key), null);
  assert.equal(document.cookie, "");
  clearWithdrawReceipt(key);
});

const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
/** This module as another tab of the browser runs it: the same storage and locks, a memory of its own. */
const otherTab = async (name: string): Promise<typeof import("./withdraw-attempt.ts")> => import(`./withdraw-attempt.ts?tab=${name}`);

async function browser(t: TestContext) {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("", { url: "https://blast.test/" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  t.after(() => {
    dom.window.close();
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
}

test("a withdrawal is never sent by two tabs", async (t) => {
  await browser(t);
  const key = "viewer|wallet|sui|1|friend";
  const other = await otherTab("twice");
  const [mine, theirs] = [withdrawAttempt(key, null), other.withdrawAttempt(key, null)];
  const answer = Promise.withResolvers<string>();
  const first = sendOnce(mine, () => answer.promise);
  let sends = 0;
  const send = async () => { sends += 1; return "sent"; };
  assert.equal(await other.sendOnce(theirs, send), null, "the first is still on its way in the other tab");
  assert.equal(sends, 0);
  rememberWithdrawDigest(mine, DIGEST);
  answer.resolve("lost");
  await first;
  // Its form opened before the first one had a digest.
  await other.sendOnce(theirs, async () => {
    assert.deepEqual([theirs.requestId, theirs.digest], [mine.requestId, DIGEST], "it only asks after the first");
  });
  clearWithdrawReceipt(key);
  assert.equal(other.withdrawAttempt(key, null).digest, null, "once it has ended here, the other tab sends a new one");
});

test("a refused request is never used again, and its late answers leave a newer withdrawal alone", async (t) => {
  await browser(t);
  const key = "viewer|wallet|sui|2|friend";
  const attempt = withdrawAttempt(key, null);
  rememberWithdrawDigest(attempt, DIGEST);
  const refused = { ...attempt };
  rememberWithdrawDigest(attempt, null);
  assert.equal(readWithdrawReceipt(key), null);
  assert.notEqual(attempt.requestId, refused.requestId);

  const newer = "3dGmKpXv3uRbT7wYc2LhNq5sDfE8jZa4oiP6Bt1Vy3nW";
  rememberWithdrawDigest(attempt, newer);
  endWithdrawal(refused, { status: "failed", message: "Not sent", digest: null, neverSent: true });
  // An older page may still hold the request with another digest.
  endWithdrawal({ ...attempt, digest: DIGEST }, { status: "sent", digest: DIGEST, transfer: null });
  assert.equal(readWithdrawReceipt(key)?.digest, newer);
  clearWithdrawReceipt(key);
});

test("a receipt is let go after three days, when what was signed can no longer run", async (t) => {
  await browser(t);
  t.mock.timers.enable({ apis: ["Date"], now: 1_798_000_000_000 });
  const key = "viewer|wallet|sui|3|friend";
  rememberWithdrawDigest(withdrawAttempt(key, null), DIGEST);
  t.mock.timers.tick(3 * 86_400_000 - 1);
  assert.equal(readWithdrawReceipt(key)?.digest, DIGEST);
  t.mock.timers.tick(1);
  assert.equal(readWithdrawReceipt(key), null);
});
