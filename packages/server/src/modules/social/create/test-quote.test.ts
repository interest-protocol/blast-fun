import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { clearCoinCatalog, installCoinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { offeredQuotes } from "@blast/server/modules/social/create/route.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";

test("the picker offers a listed quote without a separate test gate", () => {
  assert.deepEqual(offeredQuotes(null, [CREATE_TEST_SUI_QUOTE_TYPE]), [CREATE_TEST_SUI_QUOTE_TYPE]);
  assert.deepEqual(offeredQuotes(null, [CREATE_QUOTE_TYPE]), [CREATE_QUOTE_TYPE]);
  assert.deepEqual(offeredQuotes(null, null), []);
});

test("the picker excludes USDC when the deployed policy allows only SUI and TEST_SUI", () => {
  const allowed = [CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE];
  assert.deepEqual(offeredQuotes({ usd_price: "2", as_of_ms: 1 }, allowed), allowed);
  assert.deepEqual(offeredQuotes(null, allowed), [CREATE_TEST_SUI_QUOTE_TYPE]);
  assert.deepEqual(offeredQuotes({ usd_price: "2", as_of_ms: 1 }, null), []);
});


test("a second dollar coin is offered without a SUI price only when the deployed policy admits it", () => {
  const allowed = [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE, listedType("BUCK")];
  assert.deepEqual(offeredQuotes(null, allowed), [CREATE_QUOTE_TYPE, listedType("BUCK")]);
  assert.deepEqual(offeredQuotes({ usd_price: "2", as_of_ms: 1 }, allowed), allowed);
  assert.deepEqual(offeredQuotes(null, [CREATE_QUOTE_TYPE]), [CREATE_QUOTE_TYPE]);
  assert.deepEqual(offeredQuotes(null, [listedType("BUCK")]), [listedType("BUCK")]);
});


test("an ecosystem coin is offered without a SUI price only when the deployed policy admits it", () => {
  assert.deepEqual(offeredQuotes(null, [listedType("BROOK")]), [listedType("BROOK")]);
  assert.deepEqual(offeredQuotes(null, [CREATE_QUOTE_TYPE]), [CREATE_QUOTE_TYPE]);
  assert.deepEqual(offeredQuotes(null, null), []);
});

test("a raise in SUI needs its price, whatever name the list gives SUI", (t) => {
  clearCoinCatalog();
  installCoinCatalog(LISTED_COIN_ROWS.map((row) => (row.coin_type === CREATE_SUI_QUOTE_TYPE ? { ...row, symbol: "Sui" } : row)));
  t.after(() => {
    clearCoinCatalog();
    installCoinCatalog(LISTED_COIN_ROWS);
  });
  assert.deepEqual(offeredQuotes(null, [CREATE_SUI_QUOTE_TYPE]), []);
  assert.deepEqual(offeredQuotes({ usd_price: "2", as_of_ms: 1 }, [CREATE_SUI_QUOTE_TYPE]), [CREATE_SUI_QUOTE_TYPE]);
});
