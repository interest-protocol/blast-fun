import assert from "node:assert/strict";
import test from "node:test";

import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { createLeasedJob } from "./leased-job.ts";

/** One lease that never runs out: a claim names the holder and a time, a release the holder alone. */
function leases() {
  let holder: string | null = null;
  const redis: RedisCommands = {
    execute: async ([, , , , asking = "", leaseMs]) => {
      if (leaseMs === undefined) {
        if (holder === asking) holder = null;
        return 1;
      }
      holder ??= asking;
      return holder === asking ? 1 : 0;
    },
  };
  return { redis, held: () => holder !== null };
}

test("one process runs the job, and the next one takes over once it stopped and its work is done", async () => {
  const { redis, held } = leases();
  const work = Promise.withResolvers<void>();
  const ran: string[] = [];
  const job = (name: string, settled?: () => Promise<void>) =>
    createLeasedJob({ redis, lease: "test:lease", leaseMs: 1_000, visible: () => true, settled, run: async () => { ran.push(name); return name; } });
  const [first, second] = [job("first", () => work.promise), job("second")];
  assert.deepEqual([await first.tick(), await second.tick(), await first.tick()], ["first", "standby", "first"]);
  const stopped = first.stop();
  assert.equal(await first.tick(), "disabled");
  assert.equal(held(), true, "what it started is still going");
  work.resolve();
  await stopped;
  assert.equal(held(), false);
  assert.equal(await second.tick(), "second");
  assert.deepEqual(ran, ["first", "first", "second"]);
});

test("a tick that is still going is not started twice, and a failed one does not stop the next", async () => {
  const { redis } = leases();
  let fails = true;
  let runs = 0;
  const job = createLeasedJob({ redis, lease: "test:lease", leaseMs: 1_000, visible: () => true, run: async () => { runs += 1; if (fails) throw new Error("no"); return "ran"; } });
  const [one, other] = [job.tick(), job.tick()];
  assert.equal(one, other);
  await assert.rejects(one);
  fails = false;
  assert.equal(await job.tick(), "ran");
  assert.equal(runs, 2);
});
