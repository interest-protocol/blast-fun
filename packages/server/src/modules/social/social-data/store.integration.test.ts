import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import test, { type TestContext } from "node:test";

import { createRedisConnection } from "@blast/core/lib/redis.ts";
import { createXFollowerCache } from "@blast/server/modules/social/home/x-followers.ts";
import { socialDataFixture } from "../../../../test/fixtures/social-data.ts";
import { createSocialDataClient } from "./client.ts";
import { redisSocialDataStore } from "./store.ts";

const url = process.env.BLAST_TEST_REDIS_URL;
const skip = url ? false : "BLAST_TEST_REDIS_URL is not set";

/** `count` backend processes, each with its own Redis connection. */
async function fleet(t: TestContext, provider: ReturnType<typeof socialDataFixture>, count: number) {
  assert.equal(new URL(url!).hostname, "127.0.0.1");
  const clock = { offsetMs: 0 };
  const now = () => Date.now() + clock.offsetMs;
  const namespace = `social-data-test:${randomUUID()}`;
  const workers = await Promise.all(Array.from({ length: count }, async () => {
    const redis = createRedisConnection(url!, "cache");
    t.after(() => redis.close());
    for (let attempt = 0; ; attempt += 1) {
      try { await redis.execute(["PING"]); break; } catch (error) { if (attempt >= 100) throw error; await setTimeout(10); }
    }
    const store = redisSocialDataStore(redis, namespace);
    const client = createSocialDataClient({ token: "fixture-key", store, fetch: provider.fetch, now });
    return { redis, store, client, home: createXFollowerCache({ client, dailyLookups: 5_000, now }) };
  }));
  return { clock, namespace, workers };
}

const profilesOf = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [String(index + 1), { handle: `user_${index + 1}`, followers: index }]));

test("processes on their own Redis connections share one refresh, one breaker and one recovery", { skip }, async (t) => {
  const provider = socialDataFixture({ profiles: profilesOf(150) });
  const { clock, namespace, workers } = await fleet(t, provider, 6);
  const ids = Object.keys(profilesOf(150));
  const readAll = async () => {
    for (const { home } of workers) home.read(ids);
    await Promise.all(workers.map(({ home }) => home.settled()));
  };
  await readAll();
  clock.offsetMs += 10_000;
  await readAll();
  assert.deepEqual(provider.askedIds().toSorted(), ids.toSorted(), "150 accounts wanted by six processes are read once each");
  assert.equal(provider.count("ids"), 2, "in two requests");
  assert.equal(provider.count("balance"), 1);
  assert.ok(workers.every(({ home }) => home.read(ids).size === 150));

  const keys = await workers[0]!.redis.execute(["KEYS", `${namespace}:*`]) as string[];
  assert.ok(keys.length >= 150);
  for (const key of keys) assert.ok(Number(await workers[0]!.redis.execute(["PTTL", key])) > 0, "every shared key expires");

  provider.state.balanceUsd = 0;
  assert.equal((await workers[0]!.client.usersByIds(["1"])).kind, "refused");
  const refusals = await Promise.all(workers.map(({ client }) => client.userByHandle("user_1")));
  assert.equal(refusals.filter((answer) => answer.kind === "refused").length, 1, "one trial for the fleet");
  assert.ok((await Promise.all(workers.map(({ client }) => client.displayBlock(1)))).every((block) => block?.reason === "no_credits"));
  provider.state.balanceUsd = 1;
  await workers[0]!.store.remove(["trial"]);
  assert.equal((await workers[4]!.client.userByHandle("user_1")).kind, "ok");
  assert.ok((await Promise.all(workers.map(({ client }) => client.userByHandle("user_2")))).every((answer) => answer.kind === "ok"));
});

test("a lease is given back only by the process that holds it, and a counter keeps its first expiry", { skip }, async (t) => {
  const { workers: [one, two] } = await fleet(t, socialDataFixture(), 2);
  const release = await one!.store.lease("turn", 60);
  assert.ok(release);
  assert.equal(await two!.store.lease("turn", 60_000), null);
  await setTimeout(80);
  const next = await two!.store.lease("turn", 60_000);
  assert.ok(next);
  await release();
  assert.equal(await one!.store.lease("turn", 60_000), null, "a late release leaves the next holder's lease");
  await next();
  assert.ok(await one!.store.lease("turn", 60_000));

  await one!.store.extend("wait", 9_000, 60_000);
  await two!.store.extend("wait", 7_000, 60_000);
  assert.deepEqual(await one!.store.get(["wait"]), ["9000"], "the later of two waits holds");

  await one!.store.add("credits-left", 10, 60_000);
  const spent = await Promise.all([one!, two!, one!, two!].map(({ store }) => store.spend("credits-left", 3, 2)));
  assert.equal(spent.filter(Boolean).length, 2, "nobody spends past the floor");
  assert.equal(await one!.store.spend("never-set", 1, 0), false);

  assert.deepEqual([await one!.store.add("day", 5, 150), await two!.store.add("day", -2, 60_000)], [5, 3]);
  await setTimeout(170);
  assert.equal(await one!.store.add("day", 1, 60_000), 1);
});
