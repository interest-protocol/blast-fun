import assert from "node:assert/strict";
import test from "node:test";
import * as Effect from "effect/Effect";

import { watchMarket, type Observation } from "./worker.ts";

test("worker reports failed reads and cancels without sending trades", async () => {
  const events: Observation[] = [];
  let reads = 0;
  const job = watchMarket({
    coin: "example",
    maxAgeMs: 2000,
    read: async () => { reads++; throw new Error("offline"); },
    quotes: async () => assert.fail("quotes unavailable"),
  }, 1000, (event) => Effect.sync(() => { events.push(event); }).pipe(Effect.andThen(Effect.interrupt)));
  await Effect.runPromiseExit(job);
  assert.equal(reads, 1);
  assert.deepEqual(events, [{ step: "unavailable" }]);
});
