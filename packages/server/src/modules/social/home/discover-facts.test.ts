import assert from "node:assert/strict";
import test from "node:test";

import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import { createPublicPresaleReader } from "../presales/public-reads.ts";
import { readDiscoverFacts, type DiscoverSnapshot } from "./discover-facts.ts";

test("Discover loads the local snapshot when Redis is unavailable or the facts record is unusable", async () => {
  const now = () => 20_000;
  const unavailable = createPublicReadCache({
    execute: async () => { throw new Error("Valkey unavailable"); },
  }, "test-home-facts", "s".repeat(32));
  const snapshot: DiscoverSnapshot = {
    window: "24h",
    bounds: { clockMs: 19_000, presaleCheckpoint: 31, marketCheckpoint: 32 },
    asOf: { checkpoint: 31, timestamp_ms: 19_000, lag_ms: 1_000 },
    requestMs: 20_000,
  };
  const expected = { snapshot, facts: new Map(), sides: Promise.resolve([]) };
  let reads = 0;
  const load = async () => {
    reads++;
    return expected;
  };
  const sidesOf = async () => assert.fail("A rejected snapshot must use the complete local read");
  const key = "scope";
  const incompatible = createPublicPresaleReader(now);
  await incompatible(`home.discover-facts:v1:${key}`, async () => ({ version: 0, readAtMs: 19_000 }), 10_000);
  const expired = createPublicPresaleReader(now);
  await expired(`home.discover-facts:v1:${key}`, async () => ({ version: 1, readAtMs: 10_000 }), 10_000);

  for (const shared of [unavailable, incompatible, expired]) {
    assert.equal(await readDiscoverFacts({ shared, now, readAt: () => {} }, key, load, sidesOf), expected);
  }
  assert.equal(reads, 3);
});
