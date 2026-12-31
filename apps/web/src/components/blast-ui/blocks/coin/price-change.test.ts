import assert from "node:assert/strict";
import { test } from "node:test";

import { shortChange } from "./price-change.ts";

test("a large move drops its decimals before it runs into its neighbour", () => {
  assert.deepEqual([0, 342, -120, 9_999, 12_340, -99_994, 123_400, 12_345_678].map(shortChange),
    ["0.00%", "+3.42%", "\u22121.20%", "+99.99%", "+123.4%", "\u2212999.9%", "+1,234%", "+123K%"]);
});
