import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { pendingPublishCreator, publishWithDraftLock } from "./publish-draft-lock.ts";

installTestDom();

test("two wallets cannot start the same draft concurrently or take over a saved publication", async () => {
  const held = new Set<string>();
  const locks = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", { configurable: true, value: {
    async request(name: string, _options: unknown, run: (lock: unknown) => Promise<unknown>) {
      if (held.has(name)) return run(null);
      held.add(name);
      try { return await run({ name }); } finally { held.delete(name); }
    },
  } });
  try {
    for (const kind of ["create", "launch"] as const) {
      const key = `blast:${kind}:publish:v1:alice:draft`;
      held.add(key);
      await assert.rejects(publishWithDraftLock(kind, "draft", "alice", async () => assert.fail()), /another tab/);
      held.delete(key);
      const first = Promise.withResolvers<string>();
      const publish = publishWithDraftLock(kind, "draft", "alice", () => first.promise);
      await assert.rejects(publishWithDraftLock(kind, "draft", "bob", async () => assert.fail()), /another tab/);
      assert.ok(held.has(key), "an old editor cannot start while the new editor publishes");
      window.localStorage.setItem(key, JSON.stringify({ transactions: { publish_coin: {} } }));
      first.resolve("paused");
      await publish;
      await assert.rejects(publishWithDraftLock(kind, "draft", "bob", async () => assert.fail()), /wallet that started/);
      assert.equal(await publishWithDraftLock(kind, "draft", "alice", async () => "resumed"), "resumed");
      window.localStorage.removeItem(key);
      assert.equal(pendingPublishCreator(window.localStorage, kind, "draft"), null);
    }
  } finally {
    if (locks) Object.defineProperty(navigator, "locks", locks);
    else Reflect.deleteProperty(navigator, "locks");
  }
});
