import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import { promotionRead } from "@blast/core/modules/social/contracts/promotions.ts";
import { installRuntimeConfig } from "../../test/fixtures/config/runtime-config.ts";
import { promotionReadHandler, sharedPromotion } from "./promotion.ts";

const COIN = `0x${"a".repeat(64)}::x69::X69`;
const ENDS = 1_800_000_000_000;
const SELLING = { BLAST_PROMOTED_SPOTS_READ: "1", BLAST_PROMOTION_TREASURY: `0x${"7".repeat(64)}`, BLAST_PROMOTION_PRICE_SUI: "25" };
const before = { ...process.env };

beforeEach(() => { process.env.BLAST_PROMOTED_SPOTS_READ = "1"; });
afterEach(() => { process.env = { ...before }; });

/** The real cache, so a lifetime it refuses fails here and not in production; a down Redis loads every time. */
function read(key: string, price: () => Promise<{ price: { amount: number; version: string } | null }> = async () => ({ price: null })) {
  const share = createPublicReadCache({ execute: async () => { throw new Error("Redis down"); } }, "test", "s".repeat(32));
  return promotionReadHandler((coinKey) => sharedPromotion(coinKey, share, async () => ({
    live: [{ coinKey: COIN, startedAtMs: ENDS - 1, endsAtMs: ENDS }], spots: { taken: 1, freeAtMs: ENDS },
  }), price))(new Request(`https://blast.test/api/launchpad/promotions/${encodeURIComponent(key)}`));
}

test("anyone reads whether a coin is boosted and what a day costs", async () => {
  installRuntimeConfig(SELLING);
  for (const [key, endsAtMs] of [[COIN, ENDS], [`0x${"b".repeat(64)}::other::OTHER`, null]] as const) {
    const response = await read(key);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control")!, /public/);
    const body = promotionRead.parse(await response.json());
    assert.equal(body.ends_at_ms, endsAtMs);
    assert.equal(body.offer?.price_mist, "25000000000");
    assert.equal(body.offer?.free_at_ms, null);
  }
  assert.equal((await read("not a coin")).status, 400);
});

test("the admin website's price replaces the settings' own, and an unread price offers nothing", async () => {
  installRuntimeConfig(SELLING);
  const changed = promotionRead.parse(await (await read(COIN, async () => ({ price: { amount: 40, version: "admin-3" } }))).json());
  assert.deepEqual([changed.offer?.price_mist, changed.offer?.price_version], ["40000000000", "admin-3"]);
  const unread = await read(COIN, async () => { throw new Error("database down"); });
  assert.deepEqual(await unread.json(), { ends_at_ms: ENDS, offer: null }, "an old price is never shown instead");
});

test("a sale open only to test buyers is not on offer to everyone", async () => {
  installRuntimeConfig({ ...SELLING, BLAST_PROMOTION_TEST_BUYERS: `0x${"c".repeat(64)}` });
  assert.deepEqual(await (await read(COIN)).json(), { ends_at_ms: ENDS, offer: null });
});
