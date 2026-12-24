import assert from "node:assert/strict";
import test from "node:test";
import { normalizeStructTag } from "@mysten/sui/utils";

import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { exactBalance, withinPress } from "./exact-balance.ts";

const ADDRESS = `0x${"a".repeat(64)}`;
const COIN = normalizeStructTag(`0x${"b".repeat(64)}::coin::COIN`);
const read = () => exactBalance(createTestQueryClient(), async () => "token", () => () => true, ADDRESS, COIN);

test("a sale is cut from the wallet's own balance, and from nothing when that cannot be read", async (t) => {
  let answer = Response.json({ address: ADDRESS, coin_type: COIN, atoms: "8000000000000", as_of_ms: 1 });
  t.mock.method(globalThis, "fetch", async () => answer);
  assert.equal(await read(), "8000000000000");
  answer = Response.json({ error: { code: "bad_request" } }, { status: 400 });
  assert.equal(await read(), null);
});

test("an answer that comes after the press has gone stale is dropped", async () => {
  const slow = Promise.withResolvers<string>();
  const press = withinPress(slow.promise, 10);
  assert.equal(await press, null);
  slow.resolve("8000000000000");
  assert.equal(await press, null);
  assert.equal(await withinPress(Promise.resolve("7"), 10), "7");
});

test("a tab that slept past the deadline drops an answer that beats its overdue timer", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const slow = Promise.withResolvers<string>();
  const press = withinPress(slow.promise, 10);
  t.mock.timers.setTime(5_000);
  slow.resolve("8000000000000");
  assert.equal(await press, null);
});
