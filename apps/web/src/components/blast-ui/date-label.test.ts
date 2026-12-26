import assert from "node:assert/strict";
import { test } from "node:test";

import { shortUtcDate } from "./date-label.ts";

test("coin and vesting labels use the same short UTC months during hydration", () => {
  const labels = Array.from({ length: 12 }, (_, month) => shortUtcDate(new Date(Date.UTC(2026, month, 23))));
  assert.deepEqual(labels, [
    "23 Jan ’26", "23 Feb ’26", "23 Mar ’26", "23 Apr ’26", "23 May ’26", "23 Jun ’26",
    "23 Jul ’26", "23 Aug ’26", "23 Sept ’26", "23 Oct ’26", "23 Nov ’26", "23 Dec ’26",
  ]);
  assert.equal(shortUtcDate(new Date("2008-12-31T23:15:00-01:00")), "1 Jan ’09");
});
