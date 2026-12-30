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
  await tick();
  assert.equal(starts.length, 1);
  await new Promise(resolve => setTimeout(resolve, 400));
  await tick();
  assert.equal(starts.length, 2);
  assert.notEqual(starts[0], starts[1]);
  assert.deepEqual(waits, [4_750, 4_750]);
  const interactive = createPadHome({ store, read: async () => answer(1) });
  assert.ok(await interactive.read("suipump"), "on-demand first reads do not queue behind scheduled grants");
  servers.forEach(server => server.stop());
});
