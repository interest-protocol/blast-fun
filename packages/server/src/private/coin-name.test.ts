import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import { coinNameReadHandler, sharedCoinName } from "./coin-name.ts";

const COIN = `0x${"a".repeat(64)}::x69::X69`;
const LIVE = { name: "x69", coin_key: COIN, ends_at_ms: 1_800_000_000_000 };
const before = { ...process.env };

beforeEach(() => {
  process.env.BLAST_COIN_NAMES_READ = "1";
  delete process.env.BLAST_COIN_NAME_TREASURY;
});
afterEach(() => { process.env = { ...before }; });

/** The real cache, so a lifetime it refuses fails here and not in production; a down Redis loads every time. */
function handler(loads: string[] = []) {
  const share = createPublicReadCache({ execute: async () => { throw new Error("Redis down"); } }, "test", "s".repeat(32));
  return coinNameReadHandler((key) => sharedCoinName(key, share, async (asked) => {
    loads.push("name" in asked ? asked.name : asked.coinKey);
    return { name: LIVE };
  }));
}
const get = (key: string) => new Request(`https://blast.test/api/launchpad/coin-names/${encodeURIComponent(key)}`);

test("a name and a coin key are read through the shared cache", async () => {
  const loads: string[] = [];
  for (const key of ["X69", COIN]) {
    const response = await handler(loads)(get(key));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { offer: null, name: LIVE });
  }
  assert.deepEqual(loads, ["x69", COIN]);
});

test("the read switch off answers no name without loading one", async () => {
  delete process.env.BLAST_COIN_NAMES_READ;
  const loads: string[] = [];
  const response = await handler(loads)(get("x69"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { offer: null, name: null });
  assert.deepEqual(loads, []);
});

test("a key that is neither a coin nor a name is refused", async () => {
  assert.equal((await handler()(get("not a name"))).status, 400);
});
