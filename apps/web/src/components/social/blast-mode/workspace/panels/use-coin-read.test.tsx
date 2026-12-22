import assert from "node:assert/strict";
import test from "node:test";
import { startWorkspaceLiveRead } from "../live-read";
import { handClock } from "../../../../../../test/fixtures/workspace/live-clock";

test("a one-shot read receives the result without starting a poll", async () => {
  const { clock, timers } = handClock();
  const answer = Promise.withResolvers<string>();
  const seen: unknown[] = [];
  const dispose = startWorkspaceLiveRead({
    clock,
    intervalMs: null,
    read: () => answer.promise,
    receive: (value) => seen.push(value),
  });
  try {
    answer.resolve("coin metadata");
    await answer.promise;
    assert.deepEqual(seen, [{ status: "ready", value: "coin metadata" }]);
    assert.equal(timers.size, 0);
  } finally {
    dispose();
  }
});
