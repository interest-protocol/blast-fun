import assert from "node:assert/strict";
import test from "node:test";
import type { Snapshot } from "../../../../packages/core/src/modules/defillama/contracts.ts";
import { FeeSummaryUnavailable } from "../../../../packages/core/src/modules/defillama/daily-fees.ts";
import { ReplayLimitReached } from "../../../../packages/core/src/modules/defillama/source.ts";
import { failureLine, publishHours, publishScheduled, type HourSteps } from "../../scripts/defillama-publish.ts";

const first = Date.parse("2026-11-24T16:00:00Z") / 1000;
const hours = [first, first + 3600, first + 7200];

test("a scheduled run skips an hour it cannot summarize and publishes the later ones", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const published: number[] = [];
  const bases: (string | undefined)[] = [];
  const steps: HourSteps = {
    replayBase: async () => undefined,
    collect: async (start, base) => {
      bases.push(base?.source.digest);
      const replay = { tickets: [], launches: [], vaults: [] };
      return { start_timestamp: start, source: { digest: `cut-${start}` }, contracts: [], native_replay: replay } as unknown as Snapshot;
    },
    publish: async ({ start_timestamp }) => {
      if (start_timestamp === hours[1]) {
        throw new FeeSummaryUnavailable("frontend_fee_source_incomplete");
      }
      published.push(start_timestamp);
    },
  };

  await publishHours(steps, hours, true);
  assert.deepEqual(published, [hours[0], hours[2]]);
  // The hour after a skipped one still replays from the skipped hour's cut.
  assert.deepEqual(bases, [undefined, `cut-${hours[0]}`, `cut-${hours[1]}`]);
  assert.deepEqual(
    warn.mock.calls.map((call) => call.arguments),
    [["skipped hour 2026-11-24T17:00:00.000Z: frontend_fee_source_incomplete"]],
  );
  // Manual runs and every other failure still stop the run.
  await assert.rejects(publishHours(steps, hours, false), FeeSummaryUnavailable);
  const broken = { ...steps, collect: async () => Promise.reject(new Error("Launch history is incomplete")) };
  await assert.rejects(publishHours(broken, hours, true), /Launch history is incomplete/);
});

test("a failed hourly run defers the daily retry on a shared primary", async () => {
  const calls: string[] = [];
  const failHours = async () => { throw new Error("hourly source timed out"); };
  const publishDaily = async () => { calls.push("day"); };
  await assert.rejects(publishScheduled(true, failHours, publishDaily), /source timed out/);
  assert.equal(calls.length, 0);
  await assert.rejects(publishScheduled(false, failHours, publishDaily), /source timed out/);
  await publishScheduled(true, async () => { calls.push("hours"); }, publishDaily);
  assert.deepEqual(calls, ["day", "hours", "day"]);
});

test("a replay-limited hourly pass attempts one daily repair and reports the failed hour", async () => {
  const limit = new ReplayLimitReached(Date.parse("2026-12-05T00:00:00Z"), "200");
  let repairs = 0;
  await assert.rejects(publishScheduled(true, async () => { throw limit; }, async () => {
    repairs += 1;
    return { date: "2026-12-03", checkpoint: "250" };
  }), (error) => error === limit);
  assert.equal(repairs, 1);
  assert.match(failureLine(limit), /replay limit reached.*2026-12-04 UTC ending 2026-12-05T00:00:00/);
});

test("a completed older daily repair reports when it cannot advance the failed hour", async (t) => {
  const logged = t.mock.method(console, "warn", () => {});
  const limit = new ReplayLimitReached(Date.parse("2026-12-05T00:00:00Z"), "200");
  assert.equal(limit.date, "2026-12-04");
  for (const repaired of [
    { date: "2026-12-02", checkpoint: "150" },
    { date: "2026-12-04", checkpoint: "300" },
    undefined,
  ]) {
    await assert.rejects(publishScheduled(true, async () => { throw limit; }, async () => repaired),
      (error) => error === limit);
  }
  assert.equal(logged.mock.calls.length, 3);
  assert.match(logged.mock.calls[0].arguments.join(" "), /did not advance/);
});

test("a failed daily repair is reported without replacing the hourly replay error", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const limit = new ReplayLimitReached(Date.parse("2026-12-05T00:00:00Z"), "200");
  let attempts = 0;
  await assert.rejects(publishScheduled(true, async () => { throw limit; }, async () => {
    attempts += 1;
    throw new TypeError("Invalid URL postgres://user:secret@example.invalid/blast");
  }), (error) => error === limit);
  assert.equal(attempts, 1);
  assert.equal(logged.mock.calls.length, 1);
  assert.match(logged.mock.calls[0].arguments.join(" "), /Daily repair/);
  assert.doesNotMatch(logged.mock.calls[0].arguments.join(" "), /secret|example.invalid/);
});

test("failure lines show our own messages and hide driver and URL details", () => {
  assert.equal(
    failureLine(new Error("Native ingestion has not completed the interval")),
    "DefiLlama publication failed: Native ingestion has not completed the interval",
  );
  assert.equal(
    failureLine(new FeeSummaryUnavailable("frontend_fee_policy_incomplete")),
    "DefiLlama publication failed: DefiLlama fees cannot be summarized: frontend_fee_policy_incomplete",
  );
  for (const error of [
    Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), { code: "ECONNREFUSED" }),
    new TypeError("Invalid URL postgres://user:secret@db/blast"),
    new Error("bad target postgres://user:secret@db/blast"),
  ]) {
    assert.doesNotMatch(failureLine(error), /secret|ECONNREFUSED|10\.0\.0\.1/);
  }
});
