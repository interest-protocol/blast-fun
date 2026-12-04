import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_NOTIFICATION_PREFERENCES } from "@blast/core/modules/social/contracts/settings.ts";

import {
  accountPrefSavesPending,
  flushAccountShellPrefs,
  prefSaveFailureMessage,
  queueAccountShellPref,
  saveAccountTradePresets,
} from "./account-prefs.ts";

/**
 * 0175: a preference changed outside the Settings page is kept on the account,
 * but a reader folding a column or cycling the theme makes several changes in a
 * second and the route's bucket is shared with every other account change, so
 * the changes are coalesced into one `PUT` with the latest value of each.
 */

type Sent = Readonly<{ url: string; method: string | undefined; body: unknown; headers: unknown }>;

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
    sent.push({ url, method: init.method, body: init.body === undefined ? undefined : JSON.parse(String(init.body)), headers: init.headers });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof globalThis.fetch;
  return { sent, fetch };
}

const token = async () => "tok";
const quiet = { report: () => undefined, saved: () => undefined };

test("0175: a burst of changes is one PUT carrying the latest value of each", async () => {
  const { sent } = net();
  const saved: number[] = [];
  const watcher = { report: () => undefined, saved: () => saved.push(1) };
  queueAccountShellPref(token, "theme", "light", watcher, sent.length === 0 ? undefined : undefined);
  queueAccountShellPref(token, "railMini", true, watcher);
  queueAccountShellPref(token, "theme", "dark", watcher, undefined);
  assert.equal(accountPrefSavesPending(), true, "a change is waiting: no answer may be adopted");
  assert.deepEqual(sent, [], "nothing is sent while the reader is still changing things");
  // The flush uses the latest call's fetch; give it one.
  const sender = net();
  queueAccountShellPref(token, "amountsHidden", true, watcher, sender.fetch);
  assert.equal(await flushAccountShellPrefs(), null);
  assert.equal(sender.sent.length, 1, "one request for the whole burst");
  assert.deepEqual(sender.sent[0]!.body, { shell: { theme: "dark", rail_mini: true, amounts_hidden: true } });
  assert.equal(sender.sent[0]!.method, "PUT");
  assert.deepEqual(sender.sent[0]!.headers, { authorization: "Bearer tok", "content-type": "application/json" });
  assert.equal(accountPrefSavesPending(), false, "settled: a later read may be adopted");
  assert.deepEqual(saved, [1], "the reader's settings cache is told once");
  assert.equal(await flushAccountShellPrefs(), null, "nothing waiting, nothing sent");
  assert.equal(sender.sent.length, 1);
});

test("0175: a refused save says so and names what changed; this device keeps it", async () => {
  const refused = net(429, { error: { code: "rate_limited", message: "x" } });
  const shown: string[] = [];
  queueAccountShellPref(token, "theme", "dark", { report: (message) => shown.push(message), saved: () => shown.push("saved") }, refused.fetch);
  const message = await flushAccountShellPrefs();
  assert.equal(message, "The theme changed on this device. Your account couldn’t save it, so your other devices keep theirs. Code: rate_limited.");
  assert.deepEqual(shown, [message]);
  assert.equal(accountPrefSavesPending(), false);

  // Two preferences at once are named together.
  const second = net(500, { error: { code: "service_unavailable", message: "x" } });
  queueAccountShellPref(token, "railMini", true, quiet, second.fetch);
  queueAccountShellPref(token, "asideCollapsed", true, quiet, second.fetch);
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
