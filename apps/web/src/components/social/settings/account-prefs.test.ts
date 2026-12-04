import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_NOTIFICATION_PREFERENCES } from "@blast/core/modules/social/contracts/settings.ts";

import {
  accountPrefSaveMark,
  accountPrefSavesPending,
  dropQueuedShellPrefs,
  flushAccountShellPrefs,
  prefSaveFailureMessage,
  noteSettingsKept,
  queueAccountShellPref,
  saveAccountTradePresets,
  SHELL_SAVE_DELAY_MS,
} from "./account-prefs.ts";

/**
 * 0175: a preference changed outside the Settings page is kept on the account,
 * but a reader folding a column or cycling the theme makes several changes in a
 * second and the route's bucket is shared with every other account change, so
 * the changes are coalesced into one `PUT` with the latest value of each.
 */

type Sent = Readonly<{
  url: string;
  method: string | undefined;
  body: unknown;
  headers: unknown;
  keepalive: boolean | undefined;
  signal: AbortSignal | null | undefined;
}>;

/** What the route answers: every stored setting, as the client parses it. */
const ANSWER = {
  privacy: "public",
  sharing_since_ms: 1,
  commit_too_coin_type: null,
  blast_mode_confirm_actions: false,
  public_portfolio: false,
  explorer: "suiscan",
  sound: null,
  shell: {},
  trade_presets: null,
  notifications: DEFAULT_NOTIFICATION_PREFERENCES,
};

function net(status = 200, body: unknown = ANSWER) {
  const sent: Sent[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({
      url,
      method: init.method,
      body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
      headers: init.headers,
      keepalive: init.keepalive,
      signal: init.signal,
    });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof globalThis.fetch;
  return { sent, fetch };
}

const token = async () => "tok";
const ACCOUNT = "acc_1";
const quiet = { report: () => undefined, saved: () => undefined };

test("0175: a burst of changes is one PUT carrying the latest value of each", async () => {
  dropQueuedShellPrefs();
  const saved: unknown[] = [];
  const watcher = { report: () => undefined, saved: (settings: unknown) => saved.push(settings) };
  const sender = net();
  queueAccountShellPref(ACCOUNT, token, "theme", "light", watcher, sender.fetch);
  queueAccountShellPref(ACCOUNT, token, "railMini", true, watcher, sender.fetch);
  queueAccountShellPref(ACCOUNT, token, "theme", "dark", watcher, sender.fetch);
  assert.equal(accountPrefSavesPending(), true, "a change is waiting: no answer may be adopted");
  assert.equal(sender.sent.length, 0, "nothing is sent while the reader is still changing things");
  queueAccountShellPref(ACCOUNT, token, "amountsHidden", true, watcher, sender.fetch);
  assert.equal(await flushAccountShellPrefs(), null);
  assert.equal(sender.sent.length, 1, "one request for the whole burst");
  assert.deepEqual(sender.sent[0]!.body, { shell: { theme: "dark", rail_mini: true, amounts_hidden: true } });
  assert.equal(sender.sent[0]!.method, "PUT");
  assert.deepEqual(sender.sent[0]!.headers, { authorization: "Bearer tok", "content-type": "application/json" });
  assert.equal(accountPrefSavesPending(), false, "settled: a later read may be adopted");
  assert.equal(saved.length, 1, "the reader's settings cache takes the answer once");
  assert.equal(await flushAccountShellPrefs(), null, "nothing waiting, nothing sent");
  assert.equal(sender.sent.length, 1);
});

test("0175: a refused save says so and names what changed; this device keeps it", async () => {
  const refused = net(429, { error: { code: "rate_limited", message: "x" } });
  const shown: string[] = [];
  queueAccountShellPref(ACCOUNT, token, "theme", "dark", { report: (message: string) => shown.push(message), saved: () => shown.push("saved") }, refused.fetch);
  const message = await flushAccountShellPrefs();
  assert.equal(message, "The theme changed on this device. Your account couldn’t save it, so your other devices keep theirs. Code: rate_limited.");
  assert.deepEqual(shown, [message]);
  assert.equal(accountPrefSavesPending(), false);

  // Two preferences at once are named together.
  const second = net(500, { error: { code: "service_unavailable", message: "x" } });
  queueAccountShellPref(ACCOUNT, token, "railMini", true, quiet, second.fetch);
  queueAccountShellPref(ACCOUNT, token, "asideCollapsed", true, quiet, second.fetch);
  assert.match(String(await flushAccountShellPrefs()), /^Your display settings changed on this device\./);
  assert.match(prefSaveFailureMessage("The theme"), /^The theme changed on this device\. Your account couldn’t save it, so your other devices keep theirs\./);
});

test("0175: amount presets go as both rows, and a refusal is reported to the editor", async () => {
  const presets = { buy: ["10", "25", "1000", "max"], sell: ["10", "20", "30", "max"] } as const;
  const kept = net();
  assert.equal(await saveAccountTradePresets(token, presets, kept.fetch), null);
  assert.deepEqual(kept.sent[0]!.body, { trade_presets: { buy: [...presets.buy], sell: [...presets.sell] } });
  const refused = net(429, { error: { code: "rate_limited", message: "x" } });
  assert.match(String(await saveAccountTradePresets(token, presets, refused.fetch)), /^Your amount presets changed on this device\./);
});

test("0175: the burst goes on its own after the delay, with no flush of ours", async (t) => {
  dropQueuedShellPrefs();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sender = net();
  queueAccountShellPref(ACCOUNT, token, "theme", "dark", quiet, sender.fetch);
  t.mock.timers.tick(SHELL_SAVE_DELAY_MS - 1);
  assert.equal(sender.sent.length, 0, "still waiting for the changes after it");
  t.mock.timers.tick(1);
  t.mock.timers.reset();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sender.sent.length, 1);
  assert.deepEqual(sender.sent[0]!.body, { shell: { theme: "dark" } });
});

test("0175: a change back to what the account last answered is still sent", async () => {
  dropQueuedShellPrefs();
  const sender = net(200, { ...ANSWER, shell: { rail_mini: true } });
  queueAccountShellPref(ACCOUNT, token, "railMini", true, quiet, sender.fetch);
  assert.equal(await flushAccountShellPrefs(), null);
  assert.equal(sender.sent.length, 1);
  // Folded and unfolded again. What the account holds is only known from an answer
  // this device may never have received, so the reader's latest value always goes.
  queueAccountShellPref(ACCOUNT, token, "railMini", false, quiet, sender.fetch);
  assert.equal(await flushAccountShellPrefs(), null);
  queueAccountShellPref(ACCOUNT, token, "railMini", true, quiet, sender.fetch);
  assert.equal(await flushAccountShellPrefs(), null);
  assert.equal(sender.sent.length, 3, "every change the reader made reaches the account");
  assert.deepEqual(sender.sent[2]!.body, { shell: { rail_mini: true } });
  assert.equal(accountPrefSavesPending(), false);
});

test("0175: the save made as the reader leaves outlives the page, and still times out", async () => {
  dropQueuedShellPrefs();
  const sender = net();
  queueAccountShellPref(ACCOUNT, token, "theme", "dark", quiet, sender.fetch);
  assert.equal(await flushAccountShellPrefs(true), null);
  assert.equal(sender.sent[0]!.keepalive, true, "the request outlives the page it was made on");
  assert.ok(sender.sent[0]!.signal, "a tab switch leaves the page running: the request must not hang for ever");

  // The ordinary save does not need the page to survive it.
  queueAccountShellPref(ACCOUNT, token, "theme", "light", quiet, sender.fetch);
  assert.equal(await flushAccountShellPrefs(), null);
  assert.ok(!sender.sent[1]!.keepalive);
  assert.ok(sender.sent[1]!.signal);
});

test("0175: a change waiting when another account signs in is theirs, not the new one's", async () => {
  dropQueuedShellPrefs();
  const sender = net();
  queueAccountShellPref(ACCOUNT, token, "theme", "dark", quiet, sender.fetch);
  queueAccountShellPref("acc_2", token, "railMini", true, quiet, sender.fetch);
  assert.equal(await flushAccountShellPrefs(), null);
  assert.deepEqual(sender.sent[0]!.body, { shell: { rail_mini: true } }, "the first account's change is dropped");
  dropQueuedShellPrefs();
});

test("0175: the save mark moves with every settled save, so a read that spans one is not adopted", async () => {
  dropQueuedShellPrefs();
  const before = accountPrefSaveMark();
  assert.equal(before.pending, false);
  const sender = net();
  queueAccountShellPref(ACCOUNT, token, "amountsHidden", true, quiet, sender.fetch);
  assert.equal(accountPrefSaveMark().pending, true);
  await flushAccountShellPrefs();
  const after = accountPrefSaveMark();
  assert.equal(after.pending, false);
  assert.equal(after.settled, before.settled + 1);
});

/** What a backend built before migration 0175 answers: it keeps neither field. */
const BEFORE_0175 = { shell: undefined, trade_presets: undefined } as const;

test("0175: a change waiting when the read says the server keeps nothing is not sent later", async () => {
  dropQueuedShellPrefs();
  noteSettingsKept(ANSWER);
  const sender = net();
  // The reader folds the rail. The save is waiting for the ones after it.
  queueAccountShellPref(ACCOUNT, token, "theme", "dark", quiet, sender.fetch);
  // The first settings answer lands while it waits, from a server built before 0175.
  noteSettingsKept(BEFORE_0175);
  // The reader changes their mind. This device applies it and queues it nowhere,
  // so the older choice must not be left waiting in its place.
  queueAccountShellPref(ACCOUNT, token, "theme", "light", quiet, sender.fetch);
  assert.equal(accountPrefSavesPending(), false, "nothing is waiting to be sent");
  // The server keeps the look now.
  noteSettingsKept(ANSWER);
  assert.equal(await flushAccountShellPrefs(), null);
  assert.equal(sender.sent.length, 0, "the stale choice is never sent");

  // And saving works again from here.
  queueAccountShellPref(ACCOUNT, token, "theme", "light", quiet, sender.fetch);
  assert.equal(await flushAccountShellPrefs(), null);
  assert.deepEqual(sender.sent[0]?.body, { shell: { theme: "light" } });
});

test("0175: a server that keeps no amounts is sent none, and takes them once it does", async () => {
  const presets = { buy: ["5", "10", "20", "max"], sell: ["10", "20", "30", "max"] } as const;
  noteSettingsKept(BEFORE_0175);
  const closed = net();
  assert.equal(await saveAccountTradePresets(token, presets, closed.fetch), null, "no toast");
  assert.equal(closed.sent.length, 0, "a field the route does not keep is not sent");
  noteSettingsKept(ANSWER);
  const open = net();
  assert.equal(await saveAccountTradePresets(token, presets, open.fetch), null);
  assert.deepEqual(open.sent[0]?.body, { trade_presets: { buy: [...presets.buy], sell: [...presets.sell] } });
});

test("0175: a save already waiting its turn is not sent once a newer choice has replaced it", async () => {
  dropQueuedShellPrefs();
  noteSettingsKept(ANSWER);
  // A save that does not answer until it is told to, so the next one has to wait.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const slow = (async () => {
    await held;
    return new Response(JSON.stringify(ANSWER), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const shell = net();

  const amounts = saveAccountTradePresets(token, { buy: ["5", "10", "20", "max"], sell: ["10", "20", "30", "max"] }, slow);
  // The reader folds the rail. This save is handed to the queue, where it waits.
  queueAccountShellPref(ACCOUNT, token, "railMini", true, quiet, shell.fetch);
  const look = flushAccountShellPrefs();
  // The first settings answer lands: this server does not keep the look yet.
  noteSettingsKept(BEFORE_0175);
  // The reader changes their mind while it does not. The newer choice is kept on the
  // device and queued nowhere, so the waiting save is no longer anybody's choice.
  queueAccountShellPref(ACCOUNT, token, "railMini", false, quiet, shell.fetch);
  // The server keeps the look again before the queue reaches the waiting save.
  noteSettingsKept(ANSWER);

  release();
  assert.equal(await amounts, null);
  assert.equal(await look, null);
  assert.equal(shell.sent.length, 0, "the superseded save is not sent");
});
