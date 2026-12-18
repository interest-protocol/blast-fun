import assert from "node:assert/strict";
import { test } from "node:test";

import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";

import { coinNameCoinOf } from "./coin.ts";

const SUI = "0x2::sui::SUI";
const CURVE = "0x" + "c3".repeat(32) + "::x69::X69";
const PRESALE = "0x" + "ab".repeat(32);
const SALE_TOKEN = "0x" + "cd".repeat(32) + "::nogas::NOGAS";
const row = (coin_type: string, extra: Partial<{ symbol: string | null; quote_type: string; tracked_pool_only: boolean }> = {}) =>
  ({ coin_type, symbol: "X69", quote_type: SUI, tracked_pool_only: false, ...extra });

test("a name is stored under the key the coin page reads: a curve coin's type, a presale's id", () => {
  const facts = new Map([[CURVE, row(CURVE)], [PRESALE, row(SALE_TOKEN, { symbol: "NOGAS" })]]);
  assert.deepEqual(coinNameCoinOf(facts, CURVE), { key: CURVE, symbol: "X69" });
  assert.deepEqual(coinNameCoinOf(facts, PRESALE), { key: PRESALE, symbol: "NOGAS" });
  // A presale's coin type, pasted by an operator, maps to its presale id.
  assert.deepEqual(coinNameCoinOf(facts, SALE_TOKEN), { key: PRESALE, symbol: "NOGAS" });
  assert.equal(coinNameCoinOf(facts, "0x" + "ee".repeat(32)), null);
});

test("third-party pools, Test SUI launches and coins with no ticker get no name", () => {
  assert.equal(coinNameCoinOf(new Map([[CURVE, row(CURVE, { tracked_pool_only: true })]]), CURVE), null);
  assert.equal(coinNameCoinOf(new Map([[CURVE, row(CURVE, { quote_type: CREATE_TEST_SUI_QUOTE_TYPE })]]), CURVE), null);
  assert.equal(coinNameCoinOf(new Map([[CURVE, row(CURVE, { symbol: null })]]), CURVE), null);
});
