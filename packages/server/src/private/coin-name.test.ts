import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import { installRuntimeConfig } from "../../test/fixtures/config/runtime-config.ts";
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
function handler(loads: string[] = [], price: Parameters<typeof sharedCoinName>[3] = async () => ({ price: null })) {
  const share = createPublicReadCache({ execute: async () => { throw new Error("Redis down"); } }, "test", "s".repeat(32));
  return coinNameReadHandler((key) => sharedCoinName(key, share, async (asked) => {
    loads.push("name" in asked ? asked.name : asked.coinKey);
    return { name: LIVE };
  }, price));
}
const get = (key: string) => new Request(`https://blast.test/api/launchpad/coin-names/${encodeURIComponent(key)}`);

test("a name and a coin key are read through the shared cache, and a name's link carries no price", async () => {
  const loads: string[] = [];
  for (const [key, answer] of [["X69", { offer: null, name: LIVE }], [COIN, { sale: null, offer: null, name: LIVE }]] as const) {
    const response = await handler(loads)(get(key));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), answer);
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

test("a name is on sale at the admin website's price in SUI, and to a page that still reads USDC it is closed", async () => {
  installRuntimeConfig({ BLAST_COIN_NAME_TREASURY: `0x${"7".repeat(64)}` });
  const offered = async (price: Parameters<typeof sharedCoinName>[3]) => {
    const response = await handler([], price)(get(COIN));
    assert.equal(response.status, 200);
    return await response.json() as unknown;
  };
  assert.deepEqual(await offered(async () => ({ price: null })), { sale: null, offer: null, name: LIVE });
  assert.deepEqual(await offered(async () => ({ price: { amount: 75, version: "admin-3" } })),
    { sale: { price_mist: "75000000000", price_version: "admin-3", days: 365 }, offer: null, name: LIVE });
  // No price is better than an old one, and the name's link still opens.
  assert.deepEqual(await offered(async () => { throw new Error("database down"); }), { sale: null, offer: null, name: LIVE });
});

test("a USDC price that a server from before kept in the shared cache is no price in SUI", async () => {
  installRuntimeConfig({ BLAST_COIN_NAME_TREASURY: `0x${"7".repeat(64)}` });
  const kept: Record<string, unknown> = { "sale-price:coin_name:v1": { price: { amount: 75, version: "admin-1" } } };
  const share = async <Value>(key: string, load: () => Promise<Value>) => (kept[key] as Value | undefined) ?? load();
  const { sale } = await sharedCoinName({ coinKey: COIN }, share, async () => ({ name: null }), async () => ({ price: null }));
  assert.equal(sale, null);
});
