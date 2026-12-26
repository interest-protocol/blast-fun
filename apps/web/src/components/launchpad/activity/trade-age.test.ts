import assert from "node:assert/strict";
import test from "node:test";

import { tradeAge } from "./trade-age.ts";

test("receipts use full words and count calendar months, including year boundaries", () => {
  const at = Date.UTC(2024, 0, 31, 12);
  for (const [seconds, text] of [
    [-1, "Just now"], [1, "1 second ago"], [11, "11 seconds ago"], [60, "1 minute ago"],
    [3600, "1 hour ago"], [86400, "1 day ago"], [604800, "1 week ago"],
  ] as const) assert.equal(tradeAge(at, at + seconds * 1000), text);
  assert.equal(tradeAge(at, Date.UTC(2024, 1, 29, 11)), "4 weeks ago");
  assert.equal(tradeAge(at, Date.UTC(2024, 1, 29, 12)), "1 month ago");
  assert.equal(tradeAge(at, Date.UTC(2025, 0, 31, 12)), "12 months ago");
  assert.equal(tradeAge(at, at + 90000, true), "1m");
  assert.equal(tradeAge(at, at + 90000), "1 minute ago");
  assert.equal(tradeAge(at, Date.UTC(2025, 0, 31, 12), true), "12mo");
  assert.equal(tradeAge(at, 0), "—");
});
