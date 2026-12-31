import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

import { clearWithdrawReceipt, duringWithdrawalBroadcast, endWithdrawal, forgetOldReceipts, readWithdrawReceipt, reloadAfterWithdrawal, rememberWithdrawDigest, saveWithdrawReceipt, sendOnce, withdrawAttempt } from "./withdraw-attempt.ts";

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
  const [name] = Object.keys(window.localStorage);
  assert.match(name!, /^blast:pending-withdrawal:[0-9a-f]{64}$/);
  window.localStorage.clear();
  assert.equal(withdrawAttempt(key, null).digest, DIGEST);
  clearWithdrawReceipt(key);
});

// Astra, 2026-12-31: after a reload the receipt was in the storage alone, and a page that lost it sent a second withdrawal.
test("a receipt found again after a reload outlives a cleared storage too, and its next answer keeps it there again", async (t) => {
  await browser(t);
  const key = "viewer|wallet|sui|5|friend";
  rememberWithdrawDigest(withdrawAttempt(key, null), DIGEST);
  const [name] = Object.keys(window.localStorage);
  const path = "./withdraw-attempt.ts?reloaded";
  const page: typeof import("./withdraw-attempt.ts") = await import(path);
  const found = page.withdrawAttempt(key, null);
  window.localStorage.clear();
  assert.deepEqual(page.withdrawAttempt(key, null), found);
  page.rememberWithdrawDigest(found, DIGEST);
  assert.ok(window.localStorage.getItem(name!), "for the next reload");
  page.endWithdrawal(found, { status: "sent", digest: DIGEST, transfer: null });
  page.rememberWithdrawDigest(found, DIGEST);
  assert.deepEqual([page.readWithdrawReceipt(key), window.localStorage.length], [null, 0], "a late answer does not bring back one that ended");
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

type Page = typeof import("./withdraw-attempt.ts");
/** Another tab of the same browser: its own memory, the same storage and locks. */
const newTab = (name: string): Promise<Page> => import(`./withdraw-attempt.ts?tab-${name}`);
const SENT = { status: "sent", digest: DIGEST, transfer: null } as const;

test("two tabs never send the same withdrawal beside each other: the second only asks after the first", async (t) => {
  await browser(t);
  const key = "viewer|wallet|usdc|1|friend";
  const other = await newTab("beside");
  const answer = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const first = withdrawAttempt(key, null);
  const sending = sendOnce(first, async () => {
    started.resolve();
    await answer.promise;
    rememberWithdrawDigest(first, DIGEST);
    return "sent";
  });
  await started.promise;
  const second = other.withdrawAttempt(key, null);
  assert.equal(await other.sendOnce(second, async () => assert.fail("sent twice")), null, "still on its way");
  assert.equal(await other.sendOnce(other.withdrawAttempt(`${key}2`, null), async () => "sent"), "sent", "another withdrawal goes ahead");
  answer.resolve();
  assert.equal(await sending, "sent");
  assert.equal(await other.sendOnce(second, async () => second.digest), DIGEST, "a press that looked before the first was sent");
  assert.equal(other.withdrawAttempt(key, null).digest, DIGEST, "and one that looks after it");
  other.endWithdrawal(second, SENT);
  assert.equal(await other.sendOnce(other.withdrawAttempt(key, second), async () => "sent"), "sent", "an equal one, once the first has ended");
  clearWithdrawReceipt(key);
});

test("a send that throws lets go of the withdrawal for every tab", async (t) => {
  await browser(t);
  const key = "viewer|wallet|usdc|2|friend";
  const other = await newTab("throws");
  await assert.rejects(sendOnce(withdrawAttempt(key, null), () => Promise.reject(new Error("network"))), /network/);
  assert.equal(await other.sendOnce(other.withdrawAttempt(key, null), async () => "sent"), "sent");
});

for (const [name, locks] of [["without locks", undefined], ["that refuses its locks", { request: () => Promise.reject(new DOMException("Denied", "SecurityError")) }]] as const) {
  test(`a browser ${name} sends as before, and still once from one tab`, async (t) => {
    await browser(t);
    const own = Object.getOwnPropertyDescriptor(navigator, "locks");
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
    t.after(() => { if (own) Object.defineProperty(navigator, "locks", own); else Reflect.deleteProperty(navigator, "locks"); });
    const key = `viewer|wallet|usdc|3|${name}`;
    const answer = Promise.withResolvers<string>();
    const sending = sendOnce(withdrawAttempt(key, null), () => answer.promise);
    assert.equal(await sendOnce(withdrawAttempt(key, null), async () => "sent twice"), null);
    answer.resolve("sent");
    assert.equal(await sending, "sent");
    await assert.rejects(sendOnce(withdrawAttempt(key, null), () => Promise.reject(new Error("network"))), /network/);
  });
}

test("a tab that still asks after a withdrawal another tab has ended leaves that tab's newer one alone", async (t) => {
  await browser(t);
  const key = "viewer|wallet|usdc|4|friend";
  const other = await newTab("newer");
  const old = withdrawAttempt(key, null);
  rememberWithdrawDigest(old, DIGEST);
  const look = other.withdrawAttempt(key, null);
  assert.equal(look.digest, DIGEST);
  endWithdrawal(old, SENT);
  rememberWithdrawDigest(withdrawAttempt(key, null), newer);
  other.rememberWithdrawDigest(look, DIGEST);
  other.endWithdrawal(look, SENT);
  assert.deepEqual([withdrawAttempt(key, null).digest, other.withdrawAttempt(key, look).digest], [newer, newer]);
  clearWithdrawReceipt(key);
});

// Sui takes the bytes of a withdrawal for two of its days at most. Without an end, a USDC one that never left would hold back every equal one.
test("a receipt is let go three days after it was first kept, however often it was asked after", async (t) => {
  await browser(t);
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const day = 24 * 60 * 60 * 1000;
  const key = "viewer|wallet|usdc|5|friend";
  const attempt = withdrawAttempt(key, null);
  rememberWithdrawDigest(attempt, DIGEST);
  t.mock.timers.tick(2 * day);
  rememberWithdrawDigest(attempt, DIGEST);
  t.mock.timers.tick(day);
  assert.equal((await newTab("third-day")).withdrawAttempt(key, null).digest, DIGEST);
  t.mock.timers.tick(1);
  // Astra, 2026-12-31: the tab that sent it was held back for good, while a new one was free.
  assert.equal(withdrawAttempt(key, attempt).digest, null, "the tab that sent it");
  assert.equal((await newTab("later")).withdrawAttempt(key, null).digest, null, "and a new one");
  rememberWithdrawDigest(attempt, DIGEST);
  assert.deepEqual([readWithdrawReceipt(key), window.localStorage.length], [null, 0], "a late answer does not bring it back");
});

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_798_000_000_000;
const hidden = (key: string) => bytesToHex(sha256(utf8ToBytes(key)));
const cookieFor = (key: string, text: string) => { document.cookie = `__Host-blast_withdraw_${hidden(key)}=${text}; Path=/; Secure; SameSite=Strict`; };

// Astra, 2026-12-31: the cookie was read first, whatever its age.
test("an old recovery cookie neither hides a newer receipt nor takes it along", async (t) => {
  await browser(t);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  for (const [name, age] of [["over", 4 * DAY], ["still holds", DAY]] as const) {
    const key = `viewer|wallet|usdc|6|${name}`;
    cookieFor(key, `old:${DIGEST}:::${NOW - age}`);
    const late = { key, requestId: "old", digest: DIGEST };
    window.localStorage.setItem(`blast:pending-withdrawal:${hidden(key)}`, `new:${newer}:::${NOW - 1}`);
    assert.equal(withdrawAttempt(key, null).requestId, "new", name);
    const other = await newTab(`late-${age}`);
    other.endWithdrawal(late, SENT);
    assert.equal(document.cookie, "", `${name}: its own copy goes`);
    assert.equal((await newTab(`after-${age}`)).withdrawAttempt(key, null).requestId, "new", `${name}: the newer one stays`);
    clearWithdrawReceipt(key);
  }
});

test("signing out takes away the receipts that are over, and keeps one that may still go through", async (t) => {
  await browser(t);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const [over, open, old] = ["over", "open", "old"].map((name) => `viewer|wallet|usdc|7|${name}`) as [string, string, string];
  cookieFor(over, `cookie:${DIGEST}:::${NOW - 4 * DAY}`);
  window.localStorage.setItem(`blast:pending-withdrawal:${hidden(over)}`, `over:${DIGEST}:::${NOW - 4 * DAY}`);
  window.localStorage.setItem("blast:theme", "dark");
  rememberWithdrawDigest(withdrawAttempt(open, null), DIGEST);
  window.sessionStorage.setItem(`blast:pending-withdrawal:${old}`, `oldest:${newer}`);
  forgetOldReceipts();
  assert.equal(document.cookie, "");
  assert.deepEqual(Object.keys(window.localStorage).sort(), [`blast:pending-withdrawal:${hidden(open)}`, "blast:theme"].sort());
  assert.deepEqual(Object.keys(window.sessionStorage), [`blast:pending-withdrawal:${hidden(old)}`], "no longer names the wallet or the friend");
  const back = await newTab("signed-in-again");
  assert.deepEqual([back.withdrawAttempt(open, null).digest, back.withdrawAttempt(old, null).digest], [DIGEST, newer]);
  t.mock.timers.tick(3 * DAY + 1);
  back.forgetOldReceipts();
  assert.deepEqual([Object.keys(window.localStorage), window.sessionStorage.length], [["blast:theme"], 0]);
});
