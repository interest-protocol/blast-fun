import assert from "node:assert/strict";
import test from "node:test";
import { onePassAtATime, PublisherBusyError } from "../src/app/api/dev-home-publisher.ts";

test("a pass that finds the publisher connection busy is skipped and counted, never queued", async (t) => {
  const info = console.info;
  const enabled = process.env.MISSION_CONTROL_METRICS;
  const skips: unknown[] = [];
  console.info = (value: unknown) => {
    const metric = JSON.parse(String(value)) as { metric: string };
    if (metric.metric === "social.home.publisher_skip") {
      skips.push(metric);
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

  const onePass = onePassAtATime();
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
  assert.equal(lanesRan, false);
  assert.deepEqual(
    skips.map((skip) => ({ ...(skip as object), at: undefined, level: undefined })),
    [
      {
        metric: "social.home.publisher_skip",
        pass: "lanes",
        busy: "rank",
        at: undefined,
        level: undefined,
      },
    ],
  );

  finishRank("rank");
  assert.equal(await rank, "rank");
  // The connection is free again once the running pass settles, even after a failure.
  await assert.rejects(
    onePass("rank", () => Promise.reject(new Error("57014"))),
    /57014/,
  );
  assert.equal(await onePass("lanes", async () => "lanes"), "lanes");
  assert.equal(skips.length, 1);
});
