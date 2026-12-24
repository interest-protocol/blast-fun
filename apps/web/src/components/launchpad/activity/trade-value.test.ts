import assert from "node:assert/strict";
import test from "node:test";
import { compactTradeValue } from "#web/components/blast-ui/blocks/coin/trade-value.ts";

test("whole quotes stay legible without rounding a non-zero fill to zero", () => {
  const value = (n: bigint) => compactTradeValue({ n, scale: 9 }, "SUI");
  assert.equal(value(19397773810n), "19.40 SUI");
  assert.equal(value(430712329826n), "430.71 SUI");
  assert.equal(value(84583330539n), "84.58 SUI");
  assert.equal(value(999998000000000000n), "999.998M SUI");
  assert.equal(value(1n), "<0.001 SUI");
  assert.equal(value(0n), "0 SUI");
  assert.equal(value(1000000000000000000n), "1B SUI");
});
