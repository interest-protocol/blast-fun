import assert from "node:assert/strict";
import test from "node:test";

import { feeTotal } from "./ticket-fees.ts";

const fee = (usd: number | null, said = "network fee") => ({ label: said, usd, said });

test("a total adds every fee up in dollars", () => {
  assert.equal(feeTotal([fee(0.5), fee(0.02)]), "$0.52");
  assert.equal(feeTotal([fee(1_234.5)]), "$1,234.50");
  assert.equal(feeTotal([fee(0.001), fee(0)]), "<$0.01", "a small fee is never $0");
  assert.equal(feeTotal([fee(0)]), "$0");
});

test("a fee without a price stands beside the dollars, so the total never leaves it out", () => {
  assert.equal(feeTotal([fee(0.15), fee(null, "0.004 SUI")]), "$0.15 + 0.004 SUI");
  assert.equal(feeTotal([fee(0), fee(null)]), "network fee");
});

test("without a trade there is no total", () => assert.equal(feeTotal(null), null));
