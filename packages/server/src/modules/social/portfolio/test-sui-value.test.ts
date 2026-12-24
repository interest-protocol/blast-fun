import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { valueCommitments, type ValuedPosition } from "./position-value.ts";

test("test SUI commitments and refunds have zero value independently of the SUI price", () => {
  const now = 1_800_000_000_000;
  const position: ValuedPosition = { commitment: "125123456789", status: "open", quote_symbol: "TSUI", quote_type: CREATE_TEST_SUI_QUOTE_TYPE, quote_decimals: 9 };
  const price = { usd_price: "3.4187", as_of_ms: now - 30_000 };
  // The valuation also returns its unrounded sums now, so these name the parts this test is about
  // and check the sums are zero, rather than pinning the scale they happen to carry.
  const valued = valueCommitments([position], { sui: price }, now);
  assert.deepEqual(valued.commitments, { committed_usd: "0.00", claimable_usd: "0.00", has_priced_holdings: true });
  assert.equal(valued.pricesAsOfMs, null);
  assert.equal(valued.exact.committed.n, 0n);
  assert.equal(valued.exact.claimable.n, 0n);
  const unrelated = { ...position, quote_type: "another::test_sui::TEST_SUI" };
  assert.equal(valueCommitments([unrelated], { sui: price }, now).commitments.committed_usd, null);
  const partialClaim: ValuedPosition = { ...position, status: "claimable", claimable: {
    tokens: "3000000000", quote_refund: "1000000000", sale_decimals: 9, price: { usd_price: "1.25", as_of_ms: now - 1_000 },
  } };
  const claimed = valueCommitments([partialClaim], {}, now);
  assert.deepEqual(claimed.commitments, { committed_usd: "0.00", claimable_usd: "3.75" });
  assert.equal(claimed.pricesAsOfMs, now - 1_000);
  assert.equal(Number(`${claimed.exact.claimable.n}e-${claimed.exact.claimable.scale}`), 3.75);
});
