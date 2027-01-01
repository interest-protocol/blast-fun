import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import { createRedisConnection } from "@blast/core/lib/redis.ts";
import { PUBLIC_READ_OPTIONS } from "../../public-reads/shared-runtime.ts";

import { createPadHome } from "../../launchpad-market/pad-home.ts";
import type { ListedRow } from "./listed.ts";
import { createTrendingLists } from "./lists.ts";

const url = process.env.BLAST_TEST_REDIS_URL;
if (!url) throw new Error("This test needs BLAST_TEST_REDIS_URL.");
const processes = [createRedisConnection(url, "cache"), createRedisConnection(url, "cache")] as const;
before(() => Promise.all(processes.map((redis) => redis.warm())));
after(() => processes.forEach((redis) => redis.close()));

const id = (place: number) => `0x${place.toString(16).padStart(64, "0")}`;
const firstTypes = [SUI_COIN_TYPE, ...[1, 2, 3, 4].map((n) => `${id(n)}::listed::COIN`)];
const coins = Array.from({ length: 45 }, (_, place) => ({ launch_id: id(place + 1), coin_type: `${id(place + 1)}::m::M`, windows: { "24h": { traders: 90 - place, volume_usd: "5" } } }));
const listed = firstTypes.map((type, i): ListedRow => ({ kind: "large_coin", coin_type: type, symbol: `L${i}`, name: `Listed ${i}`, logo_url: null, price_usd: "2", price_at_ms: 1, change_24h_bps: null, people_24h: null }));

test("two servers make one order over a real Redis, read on in each other's list and share their reads", async () => {
  const [namespace, reads] = [`test-${randomUUID()}`, { order: 0, listed: 0 }];
  const lists = processes.map((redis) => createTrendingLists({
    firstTypes,
    readCoins: async (path) => {
      const types = new URL(path, "https://infra.test").searchParams.get("coin_types")?.split(",");
      if (!types) reads.order += 1;
      return JSON.stringify({ coins: types ? coins.filter(({ coin_type: type }) => types.includes(type)) : coins });
    },
    readListed: async () => { reads.listed += 1; return listed; },
    perps: () => ({ list: async () => ({ markets: [], missing: [], readAtMs: null }), heldList: async () => null, lines: async () => { throw new Error("off"); } }),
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

test("a phone joining the first slow preload can page across two API processes", async () => {
  const namespace = `test-${randomUUID()}`;
  let rankings = 0;
  const servers = processes.map(redis => createTrendingLists({
    firstTypes,
    readCoins: async path => {
      if (path.includes("coin_types=")) throw new Error("lines unavailable");
      rankings += 1;
      await delay(2_050);
      return JSON.stringify({ coins });
    },
    readListed: async () => listed,
    perps: () => null,
    store: { redis, namespace }, signingKey: "k", shared: createPublicReadCache(redis, namespace, "s".repeat(32), { waitMs: 3_000 }),
  }));
  const warming = servers.map(server => server.keepReady());
  const first = await servers[0]!.first(null).finally(async () => { await Promise.all(warming); });
  const next = await servers[1]!.at(first.next_cursor!);
  const again = await servers[1]!.at(first.cursor);
  assert.equal(rankings, 1);
  assert.deepEqual(first.missing, ["perps"]);
  assert.deepEqual(next?.missing, ["perps"]);
  assert.deepEqual(again?.items, first.items);
  assert.equal(new Set([...first.items, ...next!.items].map(row => "coin_type" in row ? row.coin_type : row.market_id)).size, 40);
});

test("a cold Trending process reads signed Home lines from Redis, then drops them by their original age", async () => {
  const namespace = `test-${randomUUID()}`;
  let ms = Date.now();
  const now = () => ms;
  const store = (redis: typeof processes[number]) => ({ redis, namespace, signingKey: "synthetic" });
  const line = ["0.175", ...Array<null>(32).fill(null)];
  const source = createPadHome({ store: store(processes[0]), now, read: async () => JSON.stringify({
    coins: coins.slice(0, 20).map(row => ({ ...row, status: "bonding", pad: "blast", price_usd_line: line })),
    next_offset: 20, pads_checkpoint: 1, pads_timestamp_ms: ms, provenance: { checkpoint: 1, timestamp_ms: ms },
  }) });
  await source.read("all");
  const home = createPadHome({ store: store(processes[1]), now, read: async () => { throw new Error("no market reads"); } });
  let named = 0;
  const list = createTrendingLists({
    firstTypes, now, readHome: home.trendingCoins, readListed: async () => listed, perps: () => null,
    readCoins: async path => {
      if (path.includes("coin_types=")) { named += 1; throw new Error("lines unavailable"); }
      return JSON.stringify({ coins });
    },
    store: { redis: processes[1], namespace }, signingKey: "k", shared: createPublicReadCache(processes[1], namespace, "s".repeat(32)),
  });
  const first = await list.first(null);
  assert.equal(first.items.length, 20);
  assert.ok(first.items.every(item => item.kind === "coin" && Array.isArray(item["price_usd_line"]) && item["price_usd_line"].length === 33));
  assert.equal(named, 0);
  ms += 31_000;
  const later = await list.at(first.cursor);
  assert.equal(named, 1);
  assert.equal(later?.items.length, 20);
  assert.ok(later?.items.every(item => !("price_usd_line" in item)));
});

test("a cold phone keeps its own deadline while a slower shared ranking finishes once", async () => {
  const namespace = `test-${randomUUID()}`;
  const started = Promise.withResolvers<void>();
  let rankings = 0;
  const servers = processes.map(redis => createTrendingLists({
    firstTypes, readListed: async () => listed, perps: () => null,
    readCoins: async path => {
      if (path.includes("coin_types=")) throw new Error("lines unavailable");
      rankings += 1;
      started.resolve();
      await delay(3_500);
      return JSON.stringify({ coins });
    },
    store: { redis, namespace }, signingKey: "k", shared: createPublicReadCache(redis, namespace, "s".repeat(32), PUBLIC_READ_OPTIONS.social),
  }));
  const preload = servers[0]!.keepReady();
  await started.promise;
  await assert.rejects(servers[1]!.first(null), /Neither coins nor perps/);
  // The failed first page rests for two seconds before the next request.
  await Promise.all([preload, delay(2_100)]);
  assert.equal((await servers[1]!.first(null)).items.length, 20);
  assert.equal(rankings, 1);
});
