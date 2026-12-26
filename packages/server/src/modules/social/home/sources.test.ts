import assert from "node:assert/strict";
import test from "node:test";

import { assertReadOnlyStatement } from "@blast/core/modules/database/transaction.ts";
import { installCoinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { homeDiscoverCoinSources, priceOnlyCoinSource } from "@blast/server/modules/social/home/sources.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../../core/test/fixtures/modules/social/listed-coins.ts";

test("a coin's name may hold a semicolon or read like SQL without stopping Home", (t) => {
  const names = new Map([[listedType("BROOK"), "Rock; Roll"], [listedType("BELL"), "From blast_infra.coins"], [listedType("HARBOR"), "it's; from blast_infra.coins"]]);
  installCoinCatalog(LISTED_COIN_ROWS.map((row) => ({ ...row, name: names.get(row.coin_type) ?? row.name })));
  t.after(() => installCoinCatalog(LISTED_COIN_ROWS));
  assertReadOnlyStatement(`SELECT 1 FROM ${homeDiscoverCoinSources()} coin`);
  const priceOnly = priceOnlyCoinSource([listedType("HARBOR")])!;
  assertReadOnlyStatement(priceOnly);
  // PostgreSQL's own spelling of "it's", by character code.
  assert.ok(priceOnly.includes("U&'\\+000069\\+000074\\+000027\\+000073"));
});
