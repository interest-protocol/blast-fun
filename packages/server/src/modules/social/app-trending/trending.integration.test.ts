import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";

import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import { createRedisConnection } from "@blast/core/lib/redis.ts";

import type { ListedRow } from "./listed.ts";
import { createTrendingLists } from "./lists.ts";
import { FIRST_COINS } from "./order.ts";

const url = process.env.BLAST_TEST_REDIS_URL;
if (!url) throw new Error("This test needs BLAST_TEST_REDIS_URL.");
const processes = [createRedisConnection(url, "cache"), createRedisConnection(url, "cache")] as const;
before(() => Promise.all(processes.map((redis) => redis.warm())));
after(() => processes.forEach((redis) => redis.close()));

const id = (place: number) => `0x${place.toString(16).padStart(64, "0")}`;
const coins = Array.from({ length: 45 }, (_, place) => ({ launch_id: id(place + 1), coin_type: `${id(place + 1)}::m::M`, windows: { "24h": { traders: 90 - place, volume_usd: "5" } } }));
const listed = FIRST_COINS.map(({ symbol, coin_type: type }): ListedRow => ({ kind: "large_coin", coin_type: type, symbol, name: symbol, logo_url: null, price_usd: "2", price_at_ms: 1, change_24h_bps: null, people_24h: null }));

test("two servers make one order over a real Redis, read on in each other's list and share their reads", async () => {
  const [namespace, reads] = [`test-${randomUUID()}`, { order: 0, listed: 0 }];
  const lists = processes.map((redis) => createTrendingLists({
    readCoins: async (path) => {
      const types = new URL(path, "https://infra.test").searchParams.get("coin_types")?.split(",");
      if (!types) reads.order += 1;
      return JSON.stringify({ coins: types ? coins.filter(({ coin_type: type }) => types.includes(type)) : coins });
    },
    readListed: async () => { reads.listed += 1; return listed; },
    perps: () => ({ list: async () => ({ markets: [], missing: [] }), heldList: async () => null, lines: async () => { throw new Error("off"); } }),
    store: { redis, namespace }, signingKey: "k", shared: createPublicReadCache(redis, namespace, "s".repeat(32)),
  }));
  const [one, two] = await Promise.all(lists.map((list) => list.first(null)));
  assert.equal(one!.cursor, two!.cursor);
  assert.deepEqual(reads, { order: 1, listed: 1 });
  const seen = [...one!.items];
  for (let [next, turn] = [one!.next_cursor, 1]; next; turn += 1) {
    const page: Awaited<ReturnType<(typeof lists)[0]["at"]>> = await lists[turn % 2]!.at(next);
    assert.ok(page);
    seen.push(...page.items);
    next = page.next_cursor;
  }
  assert.equal(new Set(seen.map((item) => ("coin_type" in item ? item.coin_type : item.market_id))).size, 50);
  assert.equal(seen.length, 50);
});
