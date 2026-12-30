import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createRedisConnection } from "@blast/core/lib/redis.ts";

import { createPadHome } from "./pad-home.ts";

const url = process.env.BLAST_TEST_REDIS_URL;
const NOW = 1_798_488_000_000;
const id = (place: number) => `0x${place.toString(16).padStart(64, "0")}`;
const answer = (place: number) => JSON.stringify({
  coins: [{ launch_id: id(place), pad: "suipump", status: "bonding" }], next_offset: null, pads_checkpoint: 9, pads_timestamp_ms: NOW, provenance: { checkpoint: 10, timestamp_ms: NOW },
});

test("Redis keeps the page that was read last, whichever process stores it last, and drops it by its age", { skip: url ? false : "BLAST_TEST_REDIS_URL is not set" }, async (t) => {
  assert.ok(url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname));
  const redis = createRedisConnection(url, "cache");
  t.after(() => redis.close());
  for (let look = 0; look < 50; look += 1) {
    if (await redis.execute(["PING"]).then(() => true, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const store = { redis, namespace: `test:${randomUUID()}`, signingKey: "synthetic-key" };
  const server = (atMs: number, read: () => Promise<string>, shared = store) => createPadHome({ store: shared, read, now: () => atMs });
  const shown = async (atMs: number) => JSON.parse((await server(atMs, () => Promise.reject(new Error("away"))).read("suipump"))!).coins[0].launch_id as string;

  let end: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => { end = resolve; });
  const slow = server(NOW, async () => { await wait; return answer(1); });
  const first = slow.read("suipump");
  await new Promise((resolve) => setTimeout(resolve, 200));
  // Its turns are over before its reads are.
  for (const name of ["trending", "new", "bonding", "graduated"]) await redis.execute(["DEL", `${store.namespace}:pad-home:v1:suipump:${name}:turn`]);
  await server(NOW + 1_000, () => Promise.resolve(answer(2))).read("suipump");
  assert.equal(await shown(NOW + 1_000), id(2));
  end();
  await first;
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(await shown(NOW + 1_000), id(2), "the older read doesn't take its place");

  const key = `${store.namespace}:pad-home:v1:suipump:new:page`;
  const left = Number(await redis.execute(["PTTL", key]));
  assert.ok(left > 500_000 && left <= 560_000, `${left}`);
});

test("four publishers spread Home starts across the fleet and keep the interactive path independent", { skip: !url }, async (t) => {
  assert.ok(url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname));
  const redis = createRedisConnection(url, "cache");
  t.after(() => redis.close());
  await redis.warm();
  const store = { redis, namespace: `test:${randomUUID()}`, signingKey: "synthetic" };
  const starts: string[] = [];
  const waits: (number | undefined)[] = [];
  const servers = Array.from({ length: 4 }, () => createPadHome({ store, read: async (path, timeoutMs) => {
    waits.push(timeoutMs);
    starts.push(path);
    throw new Error("reader delayed");
  } }));
  const tick = async () => {
    await Promise.all(servers.map(server => server.keepReady()));
    await new Promise(resolve => setTimeout(resolve, 45));
  };
  await tick();
  assert.equal(starts.length, 1, "one grant survives even a fast failure");
  const remaining = Number(await redis.execute(["PTTL", `${store.namespace}:pad-home:v1:all:trending:turn`]));
  assert.ok(remaining > 4_000 && remaining <= 5_000, "a fast failure keeps the original five-second turn");
  await tick();
  assert.equal(starts.length, 1);
  await new Promise(resolve => setTimeout(resolve, 400));
  await tick();
  assert.equal(starts.length, 2);
  assert.notEqual(starts[0], starts[1]);
  assert.deepEqual(waits, [7_000, 7_000]);
  const interactive = createPadHome({ store, read: async () => answer(1) });
  assert.ok(await interactive.read("suipump"), "on-demand first reads do not queue behind scheduled grants");
  servers.forEach(server => server.stop());
});

test("a slow global refresh gets its snapshot without a competing scheduled global read or a duplicate at five seconds", { skip: !url }, async (t) => {
  assert.ok(url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname));
  const redis = createRedisConnection(url, "cache");
  await redis.warm();
  const store = { redis, namespace: `test:${randomUUID()}`, signingKey: "synthetic" };
  const calls: string[] = [];
  let budget: number | undefined;
  const gate = Promise.withResolvers<void>();
  const first = createPadHome({ store, read: async (path, timeoutMs) => {
    calls.push(path);
    budget = timeoutMs;
    await gate.promise;
    return answer(1);
  } });
  const other = createPadHome({ store, read: async path => {
    calls.push(path);
    throw new Error("away");
  } });
  t.after(async () => {
    first.stop();
    other.stop();
    gate.resolve();
    await new Promise(resolve => setTimeout(resolve, 100));
    await redis.close();
  });
  await first.keepReady();
  await new Promise(resolve => setTimeout(resolve, 450));
  await other.keepReady();
  assert.equal(calls.length, 2);
  assert.match(calls[1]!, /[?&]pad=/, "a different pad can refresh, another global list must wait");
  assert.equal(budget, 7_000);
  const turn = `${store.namespace}:pad-home:v1:all:trending:turn`;
  assert.ok(Number(await redis.execute(["PTTL", turn])) > 5_000, "a direct lookup cannot duplicate the slow read at five seconds");
  await new Promise(resolve => setTimeout(resolve, 4_700));
  await other.keepReady();
  assert.match(calls[2]!, /[?&]pad=/);
  const peek = createPadHome({ store, read: async path => { calls.push(path); throw new Error("away"); }, waits: { first: 20, old: 10 } });
  await peek.read("all");
  assert.equal(calls.filter(path => path === calls[0]).length, 1);
  gate.resolve();
  for (let i = 0; i < 40 && await redis.execute(["EXISTS", turn]); i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(await redis.execute(["EXISTS", turn]), 0, "a completed slow read is immediately eligible after five seconds");
  assert.ok(await redis.execute(["EXISTS", turn.replace(/:turn$/, ":page")]), "the original result is published");
  peek.stop();
});

test("a late publisher cannot release its replacement's global read", { skip: !url }, async (t) => {
  assert.ok(url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname));
  const redis = createRedisConnection(url, "cache");
  await redis.warm();
  let released = false;
  const observed = {
    async execute(args: string[]) {
      const result = await redis.execute(args);
      if (args[3]?.endsWith(":global")) released = true;
      return result;
    },
  };
  const store = { redis: observed, namespace: `test:${randomUUID()}`, signingKey: "synthetic" };
  const gate = Promise.withResolvers<void>();
  const server = createPadHome({ store, read: async () => { await gate.promise; return answer(1); } });
  t.after(async () => { server.stop(); gate.resolve(); await new Promise(resolve => setTimeout(resolve, 100)); await redis.close(); });
  await server.keepReady();
  const active = `${store.namespace}:pad-home:v1:global`;
  const turn = `${store.namespace}:pad-home:v1:all:trending:turn`;
  const life = Number(await redis.execute(["PTTL", active]));
  assert.ok(life > 6_000 && life <= 7_500, "a lost publisher has a bounded lease");
  // A later process acquired the same turn after the first one's lease elapsed.
  for (const key of [active, turn]) await redis.execute(["SET", key, "replacement", "PX", "7500"]);
  gate.resolve();
  for (let i = 0; i < 40 && !released; i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(released, "wait for the old owner to attempt release");
  assert.equal(await redis.execute(["GET", active]), "replacement");
  assert.ok(Number(await redis.execute(["PTTL", turn])) > 5_000);
});

test("the Trending preload window leaves per-pad work eligible and releases overdue global lists first", { skip: !url }, async (t) => {
  assert.ok(url && ["127.0.0.1", "localhost"].includes(new URL(url).hostname));
  const redis = createRedisConnection(url, "cache");
  t.after(() => redis.close());
  await redis.warm();
  const store = { redis, namespace: `market:${randomUUID()}`, trendingNamespace: `social:${randomUUID()}`, signingKey: "synthetic" };
  const ranking = `${store.trendingNamespace}:app-trending:v1:preload:all`;
  const starts: string[] = [];
  const servers = [0, 1].map(() => createPadHome({ store, read: async path => {
    starts.push(path);
    throw new Error("reader delayed");
  } }));
  t.after(() => servers.forEach(server => server.stop()));
  const tick = async (ms: number) => {
    await redis.execute(["SET", ranking, "1", "PX", String(ms)]);
    await Promise.all(servers.map(server => server.keepReady()));
    assert.equal(await redis.execute(["GET", ranking]), "1", "Home must leave the ranking lease untouched");
  };
  await tick(700);
  assert.match(starts[0]!, /[?&]pad=/, "leave room before the next preload");
  await new Promise(resolve => setTimeout(resolve, 450));
  await tick(10_000);
  assert.match(starts[1]!, /[?&]pad=/, "leave room for the ranking already in progress");
  await new Promise(resolve => setTimeout(resolve, 450));
  await tick(8_500);
  assert.equal(starts.length, 3);
  assert.match(starts[2]!, /[?&]sort=volume&limit=20/);
  assert.doesNotMatch(starts[2]!, /[?&]pad=/);
  await new Promise(resolve => setTimeout(resolve, 50));
});
