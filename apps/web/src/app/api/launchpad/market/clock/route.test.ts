import assert from "node:assert/strict";
import test from "node:test";

import { GET } from "./route.ts";

test("the clock answers the time now, and no cache may keep it", async () => {
  const before = Date.now();
  const response = GET();
  const now = Number(await response.text());
  assert.ok(now >= before && now <= Date.now());
  assert.equal(response.headers.get("cache-control"), "no-store");
});
