import assert from "node:assert/strict";
import test from "node:test";

import { normalizeStructTag } from "@mysten/sui/utils";

import { CATALOG_QUOTE_COINS, CORE_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";

import {
  CREATE_DEEP_QUOTE_TYPE,
  CREATE_HASHI_BTC_QUOTE_TYPE,
  CREATE_QUOTES,
  CREATE_QUOTE_TYPE,
  CREATE_SUI_QUOTE_TYPE,
  CREATE_TEST_SUI_QUOTE_TYPE,
  CREATE_USDSUI_QUOTE_TYPE,
  CREATE_WAL_QUOTE_TYPE,
} from "./create.ts";

/**
 * The quote registry is the one place a new raise coin is added, so these
 * guard what every other screen then trusts: the tag is canonical, the row
 * agrees with the curated catalog a picker and a coin mark read, and no
 * existing coin's position moves.
 */

test("every quote carries a canonical, unique struct tag", () => {
  const seen = new Set<string>();
  for (const quote of CREATE_QUOTES) {
    assert.equal(quote.quote_type, normalizeStructTag(quote.quote_type), quote.symbol);
    assert.ok(!seen.has(quote.quote_type), `${quote.symbol} is listed twice`);
    seen.add(quote.quote_type);
    assert.ok(quote.symbol.length > 0 && quote.name.length > 0 && quote.note.length > 0, quote.quote_type);
    assert.ok(Number.isInteger(quote.decimals) && quote.decimals >= 0 && quote.decimals <= 19, quote.symbol);
  }
});

test("a real quote's ticker and decimals match the curated catalog", () => {
  const curated = new Map(CORE_COINS.map((coin) => [coin.coinType, coin]));
  for (const quote of CREATE_QUOTES) {
    if (quote.quote_type === CREATE_TEST_SUI_QUOTE_TYPE) continue;
    const coin = curated.get(quote.quote_type);
    assert.ok(coin, `${quote.symbol} has no CORE_COINS row; a coin mark and the swap picker read that catalog`);
    assert.equal(coin.symbol, quote.symbol, quote.quote_type);
    assert.equal(coin.decimals, quote.decimals, `${quote.symbol} decimals`);
  }
});

test("a catalog raise coin carries the pool its live price comes from", () => {
  assert.ok(CATALOG_QUOTE_COINS.length > 0, "no catalog coin is marked as a raise coin");
  for (const coin of CATALOG_QUOTE_COINS) {
    // Jose, 2026-11-28: every price on screen is live for every kind of coin.
    // A raise coin with no tracked pool would price a whole launch at nothing.
    assert.ok("poolKey" in coin && coin.poolKey, `${coin.symbol} has no tracked pool`);
  }
});

test("the protocol quotes keep their places, so a home lane's quote index still names the same coin", () => {
  assert.deepEqual(CREATE_QUOTES.map((quote) => quote.quote_type).slice(0, 7), [
    CREATE_SUI_QUOTE_TYPE,
    CREATE_QUOTE_TYPE,
    CREATE_USDSUI_QUOTE_TYPE,
    CREATE_WAL_QUOTE_TYPE,
    CREATE_DEEP_QUOTE_TYPE,
    CREATE_HASHI_BTC_QUOTE_TYPE,
    CREATE_TEST_SUI_QUOTE_TYPE,
  ]);
  // The catalog coins follow, in `raiseIn` order. Home sends a coin's quote as
  // its index here, so a renumbering would mislabel every lane frame in
  // flight: the number on the catalog row fixes the place, and this pins it.
  assert.deepEqual(CREATE_QUOTES.slice(7).map((quote) => quote.symbol), ["LOFI", "BLUB", "MANIFEST", "ONE"]);
  assert.deepEqual(CATALOG_QUOTE_COINS.map((coin) => ("raiseIn" in coin ? coin.raiseIn : null)), [1, 2, 3, 4], "the places are a sequence with no gaps");
  assert.deepEqual(CATALOG_QUOTE_COINS.map((coin) => coin.symbol), ["LOFI", "BLUB", "MANIFEST", "ONE"]);
  // Every catalog row that carries a place is here, so a flagged coin cannot
  // be left out of the registry by sitting somewhere unexpected in the list.
  assert.equal(CORE_COINS.filter((coin) => "raiseIn" in coin).length, CATALOG_QUOTE_COINS.length);
});
