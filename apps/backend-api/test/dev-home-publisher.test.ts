import assert from "node:assert/strict";
import test from "node:test";
import { onePassAtATime, PublisherBusyError } from "../src/app/api/dev-home-publisher.ts";

test("a pass that finds the publisher connection busy waits briefly, then is skipped and counted", async (t) => {
  const info = console.info;
  const enabled = process.env.MISSION_CONTROL_METRICS;
  const skips: Record<string, unknown>[] = [];
  console.info = (value: unknown) => {
    try {
      const metric = JSON.parse(String(value)) as Record<string, unknown>;
      if (metric.metric === "social.home.publisher_skip") {
        skips.push({ pass: metric.pass, busy: metric.busy });
      }
    } catch {
      // Not a metric line.
    }
  };
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => {
    console.info = info;
    if (enabled === undefined) {
      delete process.env.MISSION_CONTROL_METRICS;
    } else {
      process.env.MISSION_CONTROL_METRICS = enabled;
    }
  });

  const onePass = onePassAtATime(20);
  let finishRank!: (value: string) => void;
  const rank = onePass("rank", () => new Promise<string>((resolve) => (finishRank = resolve)));
  let lanesRan = false;
  await assert.rejects(
    onePass("lanes", async () => {
      lanesRan = true;
      return "lanes";
    }),
    PublisherBusyError,
  );
  assert.equal(lanesRan, false, "a skipped pass never touches the connection");
  assert.deepEqual(skips, [{ pass: "lanes", busy: "rank" }]);

  finishRank("rank");
  assert.equal(await rank, "rank");

  // A pass ahead that ends within the wait hands over the connection at once instead of costing a tick.
  const patient = onePassAtATime(10_000);
  let finishSeed!: (value: string) => void;
  const seed = patient("rank", () => new Promise<string>((resolve) => (finishSeed = resolve)));
  const startedAt = performance.now();
  const lanes = patient("lanes", async () => "lanes");
  setTimeout(() => finishSeed("seed"), 10);
  assert.equal(await seed, "seed");
  assert.equal(await lanes, "lanes");
  assert.ok(
    performance.now() - startedAt < 1_000,
    "the waiting pass runs as soon as the one ahead ends",
  );

  // The gate frees itself after a failure too.
  await assert.rejects(
    onePass("rank", () => Promise.reject(new Error("57014"))),
    /57014/,
  );
  assert.equal(await onePass("lanes", async () => "lanes"), "lanes");
  assert.equal(skips.length, 1);
});

test("an aborted pass keeps the connection shut until its server statement must have ended", async () => {
  const settleMs = 80;
  const onePass = onePassAtATime(10, settleMs);
  const aborted = AbortSignal.abort(new Error("pass budget"));
  await assert.rejects(
    onePass("lanes", () => Promise.reject(aborted.reason), aborted),
    /pass budget/,
  );
  const shutAt = performance.now();
  let rankRan = false;
  await assert.rejects(
    onePass("rank", async () => {
      rankRan = true;
    }),
    PublisherBusyError,
    "a pass right after an abort would open a second server connection",
  );
  assert.equal(rankRan, false);
  await new Promise((resolve) => setTimeout(resolve, settleMs - (performance.now() - shutAt) + 20));
  assert.equal(
    await onePass("rank", async () => "rank"),
    "rank",
    "the gate opens once the statement timeout has passed",
  );
});

test("a pass that succeeds but owes a wait (an aborted step inside it) returns at once and keeps the gate shut", async () => {
  const onePass = onePassAtATime(10, 400);
  let owed: Promise<void> | undefined = new Promise((resolve) => setTimeout(resolve, 400));
  const startedAt = performance.now();
  assert.equal(
    await onePass(
      "rank",
      async () => "rank",
      undefined,
      () => owed,
    ),
    "rank",
  );
  assert.ok(performance.now() - startedAt < 300, "the rank already read is not held back");
  owed = undefined;
  await assert.rejects(
    onePass("lanes", async () => "lanes"),
    PublisherBusyError,
    "the step's statement may still run",
  );
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(await onePass("lanes", async () => "lanes"), "lanes");
  // A hold that fails still opens the gate.
  await onePass(
    "rank",
    async () => "rank",
    undefined,
    () => Promise.reject(new Error("hold failed")),
  ).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(await onePass("lanes", async () => "lanes"), "lanes");
});
