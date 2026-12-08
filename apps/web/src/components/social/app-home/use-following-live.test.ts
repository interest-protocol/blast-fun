import assert from "node:assert/strict";
import test from "node:test";

import { poolFeed } from "./use-following-live.ts";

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
