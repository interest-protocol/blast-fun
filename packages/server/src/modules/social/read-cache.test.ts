import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import test from "node:test";
import { createReadCache, sharedLoad } from "@blast/server/modules/social/read-cache.ts";
import { createRefreshTurns } from "@blast/server/modules/social/refresh-turns.ts";
import { createPublicReadCache } from "@blast/core/lib/public-read-cache.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { PUBLIC_READ_OPTIONS } from "@blast/server/modules/public-reads/shared-runtime.ts";

test("in-flight reads coalesce even after their TTL, failed reads retry, and age never resets", async () => {
  let now = 0;
  const cache = createReadCache<number>(10_000, 2, () => now);
  const first = Promise.withResolvers<number>();
  let calls = 0;
  const load = () => { calls++; return first.promise; };
  const a = cache.read("a", load);
  now = 15_000;
  let age = 0;
  const b = cache.read("a", load, (value) => { age = value; });
  first.resolve(7);
  assert.deepEqual(await Promise.all([a, b]), [7, 7]);
  assert.equal(calls, 1);
  assert.equal(age, 15_000);
  assert.equal(await cache.read("a", async () => 8), 8);
  await assert.rejects(cache.read("bad", async () => { throw new Error("down"); }));
  assert.equal(await cache.read("bad", async () => 9), 9);
});

test("bounded entries evict old keys and clearing prevents completed or pending reuse", async () => {
  const cache = createReadCache<number>(10_000, 2);
  await cache.read("a", async () => 1);
  await cache.read("b", async () => 2);
  await cache.read("c", async () => 3);
  assert.equal(await cache.read("a", async () => 4), 4);
  const old = Promise.withResolvers<number>();
  const pending = cache.read("pending", () => old.promise);
  cache.clear();
  assert.equal(await cache.read("pending", async () => 5), 5);
  old.resolve(6);
  await pending;
  assert.equal(await cache.read("pending", async () => 7), 5);
});

test("concurrent misses load once, and past the TTL readers get the last good answer while one refresh runs", async () => {
  let now = 0;
  const cache = createReadCache<number>(10_000, 4, () => now, { ms: 20_000, label: "test" });
  let calls = 0;
  let next = Promise.withResolvers<number>();
  const load = () => { calls++; return next.promise; };
  const burst = () => Promise.all(Array.from({ length: 20 }, () => cache.read("home", load)));
  const settled = () => new Promise((resolve) => setImmediate(resolve));

  const cold = burst();
  next.resolve(1);
  assert.deepEqual(new Set(await cold), new Set([1]));
  assert.equal(calls, 1, "twenty cold misses run one load");

  now = 15_000;
  next = Promise.withResolvers<number>();
  let age = 0;
  assert.deepEqual(new Set(await burst()), new Set([1]), "stale readers do not wait on the refresh");
  assert.equal(await cache.read("home", load, (ms) => { age = ms; }), 1);
  assert.equal(age, 15_000, "a stale answer reports its real age, so the route sends it no-store");
  assert.equal(calls, 2, "one refresh for the whole burst");
  next.reject(new Error("57014"));
  await settled();
  next = Promise.withResolvers<number>();
  assert.equal(await cache.read("home", load), 1, "a failed refresh keeps the last good answer");
  assert.equal(calls, 3, "and the next stale read starts one more refresh");
  next.resolve(2);
  await settled();
  assert.equal(await cache.read("home", load), 2, "a finished refresh replaces it");
  assert.equal(calls, 3);

  now = 15_000 + 30_000;
  next = Promise.withResolvers<number>();
  const blocked = burst();
  next.resolve(3);
  assert.deepEqual(new Set(await blocked), new Set([3]), "past the stale bound, readers wait for one fresh load");
  assert.equal(calls, 4);
});

test("a read that takes over a refresh as it fails does not leave the key failing", async () => {
  // Every step between the failure and the moment its handlers have run.
  for (let steps = 0; steps < 10; steps += 1) {
    let clock = 0;
    let fail!: (error: Error) => void;
    const cache = createReadCache<number>(10, 1, () => clock, { ms: 10, label: "test" });
    await cache.read("coin", async () => 1);
    clock = 15;
    await cache.read("coin", () => new Promise((_, reject) => { fail = reject; }));
    await Promise.resolve();
    fail(new Error("late"));
    for (let step = 0; step < steps; step += 1) await Promise.resolve();
    clock = 25;
    await cache.read("coin", async () => 2).catch(() => undefined);
    assert.equal(await cache.read("coin", async () => 2), 2, `after ${steps} steps`);
  }
});

test("a load slower than a second runs once for every process, and its answer expires ten seconds after the read began", async (t) => {
  let wall = 50_000;
  t.mock.method(Date, "now", () => wall);
  const values = new Map<string, string>();
  let contention = 0;
  let storedForMs = 0;
  const redis: RedisCommands = { execute: async (args) => {
    if (args[0] === "GET") return values.get(args[1]) ?? null;
    if (args[0] === "SET") {
      if (values.has(args[1])) { contention++; return null; }
      values.set(args[1], args[2]);
      return "OK";
    }
    if (args[0] === "EVALSHA" && args[2] === "2") {
      if (values.get(args[3]) !== args[5]) return 0;
      storedForMs = Number(args[7]);
      values.set(args[4], args[6]);
      values.delete(args[3]);
      return 1;
    }
    if (args[0] === "EVALSHA" && args[2] === "1") {
      if (values.get(args[3]) === args[4]) values.delete(args[3]);
      return 1;
    }
    throw new Error("Unexpected command");
  } };
  const instance = () => ({
    cache: createReadCache<number>(10_000, 4, Date.now, { ms: 20_000, label: "test" }),
    shared: createPublicReadCache(redis, "test", "s".repeat(32), PUBLIC_READ_OPTIONS.social),
  });
  let reads = 0;
  const gate = Promise.withResolvers<void>();
  const read = (p: ReturnType<typeof instance>, age?: (ms: number) => void) =>
    p.cache.read("feed", sharedLoad(p.shared, "feed", async () => { reads++; await gate.promise; return reads; }), age);

  const [a, b, c] = [instance(), instance(), instance()];
  const first = read(a);
  while (reads === 0) await setTimeout(1);
  wall += 500; // the second process asks after the first one's read began
  let age = -1;
  const second = read(b, (ms) => { age = ms; });
  while (contention === 0) await setTimeout(1);
  await setTimeout(1_200); // past the one-second default wait
  wall += 1_000;
  gate.resolve();
  assert.deepEqual(await Promise.all([first, second]), [1, 1]);
  assert.equal(reads, 1, "the second process waits for the first one's slow read");
  assert.equal(age, 1_500, "and ages it from when that read began");
  assert.equal(storedForMs, 8_500, "Redis keeps it for what is left of ten seconds");

  wall += 8_600;
  await setTimeout(260); // past the 250 ms local tier
  assert.equal(await read(c), 2, "ten seconds after the read began, the shared answer is gone");
});

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("background refreshes take turns in the order asked, and a reader with nothing to be served never waits in the line", async () => {
  let clock = 0;
  const cache = createReadCache<string>(10, 8, () => clock, { ms: 20, label: "test", turns: createRefreshTurns(60_000) });
  for (const key of ["24h", "6h", "1h"]) await cache.read(key, async () => `${key} old`);
  clock = 15;
  const started: string[] = [];
  const gates = new Map<string, PromiseWithResolvers<string>>();
  const inBackground = new Map<string, boolean | undefined>();
  const load = (key: string) => (_: unknown, background?: boolean) => {
    started.push(key);
    inBackground.set(key, background);
    const gate = Promise.withResolvers<string>();
    gates.set(key, gate);
    return gate.promise;
  };
  const publisher = (key: string) => cache.read(key, load(key), undefined, { background: true });

  // The publisher's pass: three windows with an old answer, one never read.
  assert.deepEqual(await Promise.all(["24h", "6h", "1h"].map(publisher)), ["24h old", "6h old", "1h old"], "old answers go out at once");
  const cold = publisher("5m");
  await flush();
  assert.deepEqual(started, ["24h"], "one at a time");

  assert.equal(await cache.read("6h", load("6h")), "6h old", "a reader with an old answer leaves the line as it is");
  await flush();
  assert.deepEqual(started, ["24h"]);
  const visitor = cache.read("5m", load("5m"));
  await flush();
  assert.deepEqual(started, ["24h", "5m"], "the publisher's queued load starts for the reader who joins it");
  gates.get("5m")!.resolve("5m new");
  assert.deepEqual(await Promise.all([visitor, cold]), ["5m new", "5m new"]);
  clock = 45;
  const late = cache.read("1h", load("1h"));
  const never = cache.read("30d", load("30d"));
  await flush();
  assert.deepEqual(started, ["24h", "5m", "1h", "30d"], "past the stale bound a queued refresh starts too, and so does a first read");
  gates.get("1h")!.resolve("1h new");
  gates.get("30d")!.resolve("30d new");
  assert.deepEqual(await Promise.all([late, never]), ["1h new", "30d new"]);

  gates.get("24h")!.reject(new Error("57014"));
  await flush();
  assert.deepEqual(started, ["24h", "5m", "1h", "30d", "6h"], "a failed load gives its turn to the next in line");
  gates.get("6h")!.resolve("6h new");
  await flush();
  let age = -1;
  assert.equal(await cache.read("6h", load("6h"), (ms) => { age = ms; }), "6h new");
  assert.equal(age, 0, "an answer's age leaves out its time in the line");
  assert.deepEqual(Object.fromEntries(inBackground), { "24h": true, "5m": false, "1h": false, "30d": false, "6h": true }, "each load knows whether somebody waits for it");
});

test("a load that hangs loses its turn, and its late end gives no second one away", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const turns = createRefreshTurns(1_000);
  const order: string[] = [];
  const [stuck, second, third] = ["stuck", "second", "third"].map((name) => turns.take().granted.then((release) => { order.push(name); return release; }));
  const releaseStuck = await stuck!;
  t.mock.timers.tick(999);
  await flush();
  assert.deepEqual(order, ["stuck"]);
  t.mock.timers.tick(1);
  await second;
  releaseStuck!();
  await flush();
  assert.deepEqual(order, ["stuck", "second"], "the third still waits for the second");
  (await second!)!();
  (await third!)!();
  assert.equal(typeof await turns.take().granted, "function", "an empty line grants at once");
});
