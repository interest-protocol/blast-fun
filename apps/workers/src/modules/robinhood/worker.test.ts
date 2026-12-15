import assert from "node:assert/strict";
import test from "node:test";

import { watchMarket, type Observation } from "./worker.ts";

test("worker reports failed reads and cancels without sending trades", async () => {
  const events: Observation[] = [];
  let reads = 0;
  const controller = new AbortController();
  await watchMarket({
    coin: "example",
    maxAgeMs: 2000,
    read: async () => { reads++; throw new Error("offline"); },
    quotes: async () => assert.fail("quotes unavailable"),
  }, 1000, controller.signal, async (event) => { events.push(event); controller.abort(); });
  assert.equal(reads, 1);
  assert.deepEqual(events, [{ step: "unavailable" }]);
});

test("a stopped worker never publishes a late observation", async () => {
  const controller = new AbortController();
  await watchMarket({
    coin: "example",
    maxAgeMs: 2000,
    read: async (signal) => { controller.abort(); signal.throwIfAborted(); throw new Error("not aborted"); },
    quotes: async () => assert.fail("unexpected quotes"),
  }, 1000, controller.signal, async () => assert.fail("unexpected publication"));
});
