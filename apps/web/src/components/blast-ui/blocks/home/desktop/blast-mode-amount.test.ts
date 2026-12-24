import assert from "node:assert/strict";
import test from "node:test";

import { stepAmount } from "./blast-mode-amount.ts";

test("minus and plus go through the usual amounts of the coin, from wherever the amount stands", () => {
  assert.deepEqual([stepAmount("SUI", "2", "less"), stepAmount("SUI", "2", "more")], ["1", "5"]);
  assert.deepEqual([stepAmount("USDC", "0.05", "less"), stepAmount("USDC", "0.05", "more")], ["0.01", "0.1"]);
  assert.deepEqual([stepAmount("SUI", "3.75", "less"), stepAmount("SUI", "3.75", "more")], ["2", "5"], "an amount typed between two of them");
  assert.deepEqual([stepAmount("SUI", "0.1", "less"), stepAmount("SUI", "50", "more")], [null, null], "the ends");
  assert.deepEqual([stepAmount("SUI", "700", "less"), stepAmount("USDC", "0.001", "more")], ["50", "0.01"]);
});
