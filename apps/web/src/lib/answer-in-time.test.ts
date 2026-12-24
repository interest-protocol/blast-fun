import assert from "node:assert/strict";
import test from "node:test";

import { answerInTime } from "./answer-in-time.ts";

test("an answer in time is passed on, and one that never comes fails at the limit", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(await answerInTime(async () => "here", 1_000, "too late"), "here");
  await assert.rejects(answerInTime(async () => { throw new Error("offline"); }, 1_000, "too late"), /offline/);

  const hanging = assert.rejects(answerInTime(() => new Promise(() => undefined), 1_000, "too late"), /too late/);
  t.mock.timers.tick(1_000);
  await hanging;
});
