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

/**
 * Every raise coin the app has offered, in order, kept by hand. One list, two
 * jobs, because both break on the same edit:
 *
 * - **A place is a promise.** Home sends a coin as its index here, so a
 *   renumbering mislabels every lane frame in flight.
 * - **A coin is a promise too.** The accepted set is `CREATE_QUOTES`, and a
 *   draft saved with a coin outside it stops parsing: the server answers
 *   `service_unavailable` and the creator cannot open their own saved work.
 *   Retiring a coin means keeping its type in the catalog while the picker
 *   stops offering it.
 *
 * Ordered and equal, so deleting, renaming or reordering a coin turns this
 * red by name. Adding one costs a line here, which is the price of the two
 * promises above and the reason this is not generated from `CREATE_QUOTES` —
 * a guard derived from the thing it guards checks nothing.
 *
 * A line may be deleted only if that coin never reached the production
 * backend: a coin is offered when the backend lists it and the chain admits
 * it (`quote-coins.ts`), not when this merges. Nobody can hold a draft in a
 * coin they were never shown.
 *
 * It cannot stop someone deleting a coin and its line together. That is the
 * shape of a ledger, not a hole in this one.
 */
const OFFERED_QUOTE_TYPES: readonly string[] = [
  "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI",
  "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC",
  "0x44f838219cf67b058f3b37907b655f226153c18e33dfcd0da559a844fea9b1c1::usdsui::USDSUI",
  "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL",
  "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP",
  "0xd30fb3f8914efdbeb7b8e85fae1d65dc584b44a1281f66737b92bb9f03a59d06::btc::BTC",
  "0x963331df9a26c8674c33eb97655fe44807d5ff1aa4092bcbe2bdbe044b17b03d::test_sui::TEST_SUI",
  // The four below go live with this change, which is what puts them here.
  "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI",
  "0xfa7ac3951fdca92c5200d468d31a365eb03b2be9936fde615e69f0c1274ad3a0::BLUB::BLUB",
  "0xc466c28d87b3d5cd34f3d5c088751532d71a38d93a8aae4551dd56272cfb4355::manifest::MANIFEST",
  "0xaaffd090b57fcdcf293f7e7ec59c119acc910eeb5fc4aadfb4185fa56b6a2cb5::suipump::SUIPUMP",
];

test("every raise coin the app has offered is still offered, in the same place", () => {
  assert.deepEqual([...CREATE_QUOTES.map((quote) => quote.quote_type)], [...OFFERED_QUOTE_TYPES]);
  // The protocol seven are the constants, not seven look-alike strings.
  assert.deepEqual(OFFERED_QUOTE_TYPES.slice(0, 7), [
    CREATE_SUI_QUOTE_TYPE,
    CREATE_QUOTE_TYPE,
    CREATE_USDSUI_QUOTE_TYPE,
    CREATE_WAL_QUOTE_TYPE,
    CREATE_DEEP_QUOTE_TYPE,
    CREATE_HASHI_BTC_QUOTE_TYPE,
    CREATE_TEST_SUI_QUOTE_TYPE,
  ]);
  // The catalog coins follow in `raiseIn` order, and the number on each row
  // fixes the place the list above pins.
  assert.deepEqual(
    CATALOG_QUOTE_COINS.map((coin) => ("raiseIn" in coin ? coin.raiseIn : null)),
    CATALOG_QUOTE_COINS.map((_, index) => index + 1),
    "the places are a sequence with no gaps, in order: computed, so adding a coin costs no edit here",
  );
  // Every catalog row that carries a place is here, so a flagged coin cannot
  // be left out of the registry by sitting somewhere unexpected in the list.
  assert.equal(CORE_COINS.filter((coin) => "raiseIn" in coin).length, CATALOG_QUOTE_COINS.length);
});
