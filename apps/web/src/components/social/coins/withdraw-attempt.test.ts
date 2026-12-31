import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { clearWithdrawReceipt, duringWithdrawalBroadcast, endWithdrawal, readWithdrawReceipt, reloadAfterWithdrawal, rememberWithdrawDigest, saveWithdrawReceipt, withdrawAttempt } from "./withdraw-attempt.ts";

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
    Object.defineProperty(page.window, "sessionStorage", { get() { throw new Error("Storage is disabled"); } });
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

const newer = "3dGmKpXv3uRbT7wYc2LhNq5sDfE8jZa4oiP6Bt1Vy3nW";
const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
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

test("a receipt outlives a storage the trader clears, and names nobody in it", async (t) => {
  await browser(t);
  const key = "viewer|wallet|sui|1|friend";
  rememberWithdrawDigest(withdrawAttempt(key, null), DIGEST);
  const [name] = Object.keys(window.sessionStorage);
  assert.match(name!, /^blast:pending-withdrawal:[0-9a-f]{64}$/);
  assert.equal(window.localStorage.length, 0, "it is this tab's alone");
  window.sessionStorage.clear();
  assert.equal(withdrawAttempt(key, null).digest, DIGEST);
  clearWithdrawReceipt(key);
});

// Astra, 2026-12-31: after a reload the receipt was in the storage alone, and a page that lost it sent a second withdrawal.
test("a receipt found again after a reload outlives a cleared storage too, and its next answer keeps it there again", async (t) => {
  await browser(t);
  const key = "viewer|wallet|sui|5|friend";
  rememberWithdrawDigest(withdrawAttempt(key, null), DIGEST);
  const [name] = Object.keys(window.sessionStorage);
  const path = "./withdraw-attempt.ts?reloaded";
  const page: typeof import("./withdraw-attempt.ts") = await import(path);
  const found = page.withdrawAttempt(key, null);
  window.sessionStorage.clear();
  assert.deepEqual(page.withdrawAttempt(key, null), found);
  page.rememberWithdrawDigest(found, DIGEST);
  assert.ok(window.sessionStorage.getItem(name!), "for the next reload");
  page.endWithdrawal(found, { status: "sent", digest: DIGEST, transfer: null });
  page.rememberWithdrawDigest(found, DIGEST);
  assert.deepEqual([page.readWithdrawReceipt(key), window.sessionStorage.length], [null, 0], "a late answer does not bring back one that ended");
  clearWithdrawReceipt(key);
});

test("a receipt from before this version is still read, and let go", async (t) => {
  await browser(t);
  const key = "viewer|wallet|sui|4|friend";
  window.sessionStorage.setItem(`blast:pending-withdrawal:${key}`, `request:${DIGEST}:5:reservation`);
  const attempt = withdrawAttempt(key, null);
  assert.deepEqual(attempt, { key, requestId: "request", digest: DIGEST, reservation: { id: "reservation", sendByMs: 5 } });
  endWithdrawal(attempt, { status: "sent", digest: DIGEST, transfer: null });
  assert.equal(window.sessionStorage.length, 0);
});

test("a withdrawal is asked after again when a late answer does not know its end, unless it was sent for certain", async (t) => {
  await browser(t);
  const reservation = { id: "reservation", sendByMs: 1 };
  for (const [name, result, asks] of [
    ["sent", { status: "sent", digest: DIGEST, transfer: null }, null],
    ["failed", { status: "failed", message: "Failed", digest: DIGEST }, DIGEST],
    ["never sent", { status: "failed", message: "Not sent", digest: null, neverSent: true }, DIGEST],
  ] as const) {
    const key = `viewer|wallet|sui|6|${name}`;
    const first = withdrawAttempt(key, null);
    rememberWithdrawDigest(first, DIGEST, reservation);
    const look = withdrawAttempt(key, null);
    endWithdrawal(first, result);
    assert.equal(withdrawAttempt(key, null).digest, null, `${name}: the window that heard it sends anew`);
    assert.equal(withdrawAttempt(key, look).digest, asks, `${name}: the window that still asks`);
    rememberWithdrawDigest(look, DIGEST);
    assert.deepEqual([withdrawAttempt(key, null).digest, withdrawAttempt(key, null).reservation], [asks, asks ? reservation : undefined], `${name}: after a late answer`);
    clearWithdrawReceipt(key);
  }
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

  rememberWithdrawDigest(attempt, newer);
  endWithdrawal(refused, { status: "failed", message: "Not sent", digest: null, neverSent: true });
  // An older page may still hold the request with another digest.
  endWithdrawal({ ...attempt, digest: DIGEST }, { status: "sent", digest: DIGEST, transfer: null });
  assert.equal(readWithdrawReceipt(key)?.digest, newer);
  clearWithdrawReceipt(key);
});

test("a look at a refused withdrawal never touches the one sent after it", async (t) => {
  await browser(t);
  const key = "viewer|wallet|sui|3|friend";
  const first = withdrawAttempt(key, null);
  rememberWithdrawDigest(first, DIGEST, { id: "reservation", sendByMs: 1 });
  // The form is opened again while the first answer is out, and its press only asks after the first.
  const look = withdrawAttempt(key, first);
  rememberWithdrawDigest(first, null);
  const next = withdrawAttempt(key, first);
  assert.equal(next.digest, null);
  rememberWithdrawDigest(next, newer);
  assert.deepEqual([look.requestId === next.requestId, look.digest], [false, DIGEST]);
  endWithdrawal(look, { status: "failed", message: "Not sent", digest: null, neverSent: true });
  assert.equal(withdrawAttempt(key, look).digest, newer, "the next press asks after the newer one");
  clearWithdrawReceipt(key);
});
