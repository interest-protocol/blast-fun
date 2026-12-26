import assert from "node:assert/strict";
import { test } from "node:test";

import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";

import { listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";
import { launchedCoinOf, listedCoinOf } from "./coin.ts";

const SUI = "0x2::sui::SUI";
const CURVE = "0x" + "c3".repeat(32) + "::x69::X69";
const PRESALE = "0x" + "ab".repeat(32);
const SALE_TOKEN = "0x" + "cd".repeat(32) + "::nogas::NOGAS";
const row = (coin_type: string, extra: Partial<{ symbol: string | null; quote_type: string; tracked_pool_only: boolean }> = {}) =>
  ({ coin_type, symbol: "X69", quote_type: SUI, tracked_pool_only: false, ...extra });

test("a name is stored under the key the coin page reads: a curve coin's type, a presale's id", () => {
  const facts = new Map([[CURVE, row(CURVE)], [PRESALE, row(SALE_TOKEN, { symbol: "NOGAS" })]]);
  assert.deepEqual(launchedCoinOf(facts, CURVE), { key: CURVE, symbol: "X69", listed: false });
  assert.deepEqual(launchedCoinOf(facts, PRESALE), { key: PRESALE, symbol: "NOGAS", listed: false });
  // A presale's coin type, pasted by an operator, maps to its presale id.
  assert.deepEqual(launchedCoinOf(facts, SALE_TOKEN), { key: PRESALE, symbol: "NOGAS", listed: false });
  assert.equal(launchedCoinOf(facts, "0x" + "ee".repeat(32)), null);
});

test("every listed coin can have a name, with or without a Home row or a pool", () => {
  for (const symbol of ["OLDIE", "SUI", "vaultBTC", "HARBOR"]) {
    assert.deepEqual(listedCoinOf(listedType(symbol)), { key: listedType(symbol), symbol, listed: true });
  }
  assert.equal(listedCoinOf(CURVE), null);
  assert.equal(listedCoinOf(PRESALE), null);
  assert.equal(listedCoinOf(CREATE_TEST_SUI_QUOTE_TYPE), null);
});

test("unlisted third-party pools, Test SUI launches and coins with no ticker get no name", () => {
  assert.equal(launchedCoinOf(new Map([[CURVE, row(CURVE, { tracked_pool_only: true })]]), CURVE), null);
  assert.equal(launchedCoinOf(new Map([[CURVE, row(CURVE, { quote_type: CREATE_TEST_SUI_QUOTE_TYPE })]]), CURVE), null);
  assert.equal(launchedCoinOf(new Map([[CURVE, row(CURVE, { symbol: null })]]), CURVE), null);
});
