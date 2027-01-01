import assert from "node:assert/strict";
import test from "node:test";

import type { FactsRow } from "./coins.ts";
import { curveLiquidityOf } from "./pool-liquidity.ts";

const NOW = 1_764_800_000_000;
const curve = (over: Partial<FactsRow> = {}) =>
  ({ quote_reserve: "20000000000", virtual_quote_reserve: "900000000000", quote_decimals: 9, quote_price_usd: "3.5", quote_price_as_of_ms: String(NOW), ...over }) as FactsRow;

test("a curve's money is what buyers paid in, at a price from no later than the read", () => {
  assert.deepEqual(curveLiquidityOf(curve(), NOW), { usd: "70.00" }, "without the virtual reserve");
  assert.equal(curveLiquidityOf(curve({ quote_price_as_of_ms: String(NOW + 1) }), NOW), undefined, "a price from after the read");
  assert.equal(curveLiquidityOf(curve({ quote_price_usd: null }), NOW), undefined);
  assert.equal(curveLiquidityOf(curve({ quote_price_as_of_ms: null }), NOW), undefined, "a price of an unknown age");
});
