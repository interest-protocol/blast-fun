import assert from "node:assert/strict";
import test from "node:test";
import { feedItem } from "../../../../test/fixtures/social/feed-fixtures.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { window } = installTestDom();
const { readVisits, saveHistory } = await import("./visits.ts");
const { rememberRocket, deviceLikes, syncHistory } = await import("./device.ts");
const signal = new AbortController().signal;
const getAccessToken = async () => null;

test("device history separates signed-in accounts and guests without calling the shared API", { skip: syncHistory }, async t => {
  const request = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected request"); });
  const a = { owner: "alice", scope: "a", getAccessToken };
  const b = { owner: "bob", scope: "b", getAccessToken };
  const visit = { kind: "profile", key: "trader" } as const;
  assert.ok(await saveHistory(a, Promise.resolve({ action: "visit", visit })));
  assert.deepEqual((await readVisits(a, signal))[0]?.visit, visit);
  assert.deepEqual(await readVisits(b, signal), []);
  assert.deepEqual(await readVisits({ ...b, owner: "guest" }, signal), []);
  assert.ok(await saveHistory(a, Promise.resolve({ action: "clear" })));
  assert.deepEqual(await readVisits(a, signal), []);
  assert.equal(request.mock.callCount(), 0);
});

test("device likes keep only IDs, recheck rockets, skip hidden posts and respect unlikes", { skip: syncHistory }, async t => {
  const item = feedItem();
  const hidden = "a:4999:1:0:0";
  const removed = "a:4998:1:0:0";
  const request = t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (String(input).endsWith("/viewer-state")) return Response.json({
      reactions: { [item.entry_id]: ["rocket"], [hidden]: ["rocket"], [removed]: [] },
      follows: { accounts: {}, presales: {} }, follows_you: {}, backers: {},
    });
    if (String(input).endsWith(encodeURIComponent(hidden))) return Response.json({ error: { code: "not_found" } }, { status: 404 });
    return Response.json({ item, as_of: { checkpoint: 3, timestamp_ms: Date.now(), lag_ms: 0 } });
  });
  for (const id of [hidden, removed, item.entry_id, item.entry_id]) rememberRocket("alice", id, true);
  assert.deepEqual(await deviceLikes("bob", getAccessToken, signal), []);
  const rows = await deviceLikes("alice", getAccessToken, signal);
  assert.equal(request.mock.callCount(), 3);
  assert.deepEqual(rows.map(row => row.text), [item.why!.text]);
  assert.ok(!window.localStorage.getItem("blast.history.likes.v1/alice")!.includes("mirachen"));
  rememberRocket("alice", item.entry_id, false);
  assert.deepEqual(await deviceLikes("alice", getAccessToken, signal), []);
});
