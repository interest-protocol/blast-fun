import assert from "node:assert/strict";
import test from "node:test";

import { poolFeed, poolLive, unpricedPools } from "./use-following-live.ts";

test("one pool the relay cannot serve does not mark the Following rows old", () => {
  const report = poolFeed();
  assert.equal(report("a", "live"), true);
  assert.equal(report("b", "live"), true);
  assert.equal(report("c", "unavailable"), true, "an unavailable pool among live ones keeps the feed live");
  assert.equal(report("b", "stale"), false, "a pool whose numbers stopped makes the feed stale");
  assert.equal(report("b", "live"), true);
  assert.equal(report("a", "reconnecting"), true, "one reconnecting pool is not the socket going down");
  assert.equal(report("b", "reconnecting"), false, "every pool reconnecting or unavailable is the socket down");
});

test("a row's figures read old by its own pool: a recovering pool's held figures, not the others'", () => {
  const states = new Map([["a", "live"], ["b", "recovering"], ["c", "stale"]] as const);
  assert.equal(poolLive(states, "a"), true);
  assert.equal(poolLive(states, "b"), false, "recovering keeps the last figures, so they are old");
  assert.equal(poolLive(states, "c"), false);
  assert.equal(poolLive(states, "d"), true, "a pool that has not reported shows the read's own figures");
  assert.equal(poolLive(states, null), true, "a row with no pool has no held figures");
  const report = poolFeed();
  assert.equal(report("b", "recovering"), true, "the feed as a whole stays live meanwhile");
});

test("the newest word on a pool says whether its newest trade has a price", () => {
  const hear = unpricedPools();
  const none = hear("a", 10, true);
  assert.deepEqual([...none], []);
  assert.deepEqual([...hear("a", 12, false)], ["a"]);
  assert.deepEqual([...hear("a", 11, true)], ["a"], "figures from before that trade do not undo it");
  assert.deepEqual([...hear("b", 11, true)], ["a"], "nor does another pool");
  assert.deepEqual([...hear("a", 12, true)], []);
  assert.equal(hear("a", 13, true), hear("b", 14, true), "nothing changed, so nothing is drawn again");
});
