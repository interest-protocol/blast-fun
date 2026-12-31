import assert from "node:assert/strict";
import test from "node:test";

import { listenersOf, olderSafari } from "../../../test/fixtures/older-safari.ts";
import { telegramClient } from "./client.ts";

const ID = "84a28d7e-41f2-4c43-b30d-7c5023122694";
const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";

// Astra, 2026-12-31: in Safari 16.4 to 17.3 a signed purchase threw before it was sent.
test("a purchase is sent once in older Safari too, and nothing listens on once it is answered", async (t) => {
  olderSafari(t);
  const page = new AbortController();
  const listening = listenersOf(t, page.signal);
  const sent = t.mock.method(globalThis, "fetch", async () => Response.json({ status: "submitted", digest: DIGEST }));
  const buy = await telegramClient(async () => "token", page.signal).submitOwnerBuy(ID, DIGEST, "signature");
  assert.equal(buy.digest, DIGEST);
  assert.equal(sent.mock.callCount(), 1);
  assert.equal(listening(), 0);
});

test("leaving the page ends a purchase that waits for its answer, in older Safari too", async (t) => {
  olderSafari(t);
  const page = new AbortController();
  const listening = listenersOf(t, page.signal);
  const asked = Promise.withResolvers<void>();
  t.mock.method(globalThis, "fetch", (_: unknown, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
    asked.resolve();
  }));
  const buy = telegramClient(async () => "token", page.signal).submitOwnerBuy(ID, DIGEST, "signature");
  await asked.promise;
  page.abort(new Error("left"));
  await assert.rejects(buy, /left/);
  assert.equal(listening(), 0);
});
