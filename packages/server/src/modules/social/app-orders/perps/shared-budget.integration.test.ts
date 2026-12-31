import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { createRedisConnection } from "@blast/core/lib/redis.ts";

import { takeTogether } from "./shared-budget.ts";

const url = process.env.BLAST_TEST_REDIS_URL;
if (!url) throw new Error("This test needs BLAST_TEST_REDIS_URL.");
const processes = [createRedisConnection(url, "cache"), createRedisConnection(url, "cache")] as const;
before(() => Promise.all(processes.map((redis) => redis.warm())));
after(() => processes.forEach((redis) => redis.close()));

test("two processes share one count, and it frees up as the window passes", async () => {
  const budget = { venue: "test", most: 5, windowMs: 400 };
  const namespace = `test-${randomUUID()}`;
  const [one, two] = processes.map((redis) => takeTogether(redis, namespace, budget));
  const taken = await Promise.all(Array.from({ length: 12 }, (_, turn) => (turn % 2 ? one! : two!)()));
  assert.equal(taken.filter((allowed) => allowed === true).length, 5);
  assert.equal(taken.filter((allowed) => allowed === false).length, 7);
  await delay(450);
  assert.equal(await one!(), true);
  // Another venue has its own count.
  assert.equal(await takeTogether(processes[0], namespace, { ...budget, venue: "other", most: 1 })(), true);
});
