import assert from "node:assert/strict";
import { test } from "node:test";

import type { PnlAsset } from "@blast/core/web/contracts/pnl.ts";

import { saleMade } from "./use-sale-result.ts";

const asset = (realized_usd: string | null) => ({ realized_usd }) as PnlAsset;

test("a sale made what the record says it added", () => {
  assert.equal(saleMade(asset("10.00"), asset("122.50")), 11_250n);
  assert.equal(saleMade(asset("-5.00"), asset("-8.00")), -300n, "a loss is told apart, so that nothing is said");
});

test("a sale the record does not know yet, or whose cost it does not know, made nothing that can be told", () => {
  assert.equal(saleMade(asset("10.00"), asset("10.00")), null);
  assert.equal(saleMade(undefined, asset("10.00")), null);
  assert.equal(saleMade(asset(null), asset("10.00")), null);
  assert.equal(saleMade(asset("10.00"), asset(null)), null);
  assert.equal(saleMade(asset("10.00"), undefined), null);
});
