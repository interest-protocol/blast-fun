import assert from "node:assert/strict";
import test from "node:test";

import { LISTED_COIN_ROWS } from "../../../../test/fixtures/modules/social/listed-coins.ts";
import { installCoinCatalog, listedCoins } from "../coins/coin-catalog.ts";
import { realCoinsFirst, type RankedCoin } from "./search-order.ts";

const catalog = (symbol: string) => listedCoins().find((coin) => coin.symbol === symbol)!;
const launch = (symbol: string, n: number, more: object = {}) => ({ symbol, name: symbol, coinType: `0x${String(n).padStart(64, "0")}::coin::COIN`, ...more });
const order = (term: string, ...coins: RankedCoin[]) => realCoinsFirst(coins, term, (coin) => coin);

test("a copy never stands above the coin it copies, however much it trades", () => {
  for (const symbol of ["HARBOR", "USDC"]) {
    const real = catalog(symbol);
    const part = symbol.slice(0, 3);
    const copy = launch(symbol, 1);
    // A launch whose ticker is the shorter term itself, as USD is beside USDC.
    const short = launch(part, 2);
    const other = launch(`${part}X`, 3);
    assert.deepEqual(order(symbol.toLowerCase(), copy, other, real), [real, copy, other]);
    assert.deepEqual(order(symbol.toLowerCase(), other, copy, real), [real, other, copy], "a dead copy is not raised for its ticker");
    assert.deepEqual(order(part.toLowerCase(), copy, short, other, real), [real, short, copy, other]);
    assert.deepEqual(order("", copy, real), [copy, real], "nothing typed keeps the ranking");
  }
  // Past the two that lead, a catalog coin still comes before its own copy.
  const [first, second, third, copied] = ["SUI", "suiTETHER", "BUCK", "HARBOR"].map(catalog);
  const copy = launch("HARBOR", 4);
  const hot = launch("SUSHI", 5);
  assert.deepEqual(order("su", first!, second!, third!, copied!, hot, copy), [first, second, third, hot, copied, copy]);
});

test("coins that wear a check come before launches, but not before the exact ticker", () => {
  const joey = launch("JOEY", 1, { verified: true });
  const copies = [launch("JOEY", 2), launch("JOEY", 3)];
  assert.deepEqual(order("joey", ...copies, joey), [joey, ...copies]);
  assert.deepEqual(order("jo", ...copies, joey), [joey, ...copies]);
  const cat = launch("CAT", 4);
  const warcat = launch("WARCAT", 5, { verified: true });
  const bcat = launch("BCAT", 6);
  assert.deepEqual(order("cat", bcat, warcat, cat), [cat, warcat, bcat]);
  assert.deepEqual(order("cat", bcat, warcat), [warcat, bcat]);
});

test("a check in our catalog counts without the search service saying so", () => {
  // SOLO's community is verified, OLDIE's team is.
  const [sui, tether, buck, leaf, solo, oldie] = ["SUI", "suiTETHER", "BUCK", "LEAF", "SOLO", "OLDIE"].map(catalog);
  assert.deepEqual(order("su", sui!, tether!, buck!, leaf!, solo!).slice(0, 2), [sui, solo]);
  const launched = launch("GOLDIGGER", 1);
  assert.deepEqual(order("ldi", tether!, buck!, leaf!, launched, oldie!), [oldie, tether, buck, launched, leaf]);
});

test("one of Blast's own first coins leads the launches only with its team check", () => {
  const search = () => {
    const [tether, buck, oldie] = ["suiTETHER", "BUCK", "OLDIE"].map(catalog);
    return order("ldi", tether!, buck!, launch("GOLDIGGER", 1), oldie!).map((coin) => coin.symbol);
  };
  assert.deepEqual(search(), ["OLDIE", "suiTETHER", "BUCK", "GOLDIGGER"]);
  try {
    installCoinCatalog(LISTED_COIN_ROWS.map((row) => (row.symbol === "OLDIE" ? { ...row, verified_team: false } : row)));
    assert.deepEqual(search(), ["suiTETHER", "BUCK", "GOLDIGGER", "OLDIE"]);
  } finally {
    installCoinCatalog(LISTED_COIN_ROWS);
  }
});

test("a check on SUI, USDC and the like does not push the launches down", () => {
  const search = () => {
    const [sui, tether, buck, harbor, solo] = ["SUI", "suiTETHER", "BUCK", "HARBOR", "SOLO"].map(catalog);
    return order("su", sui!, tether!, buck!, harbor!, solo!, launch("SUSHI", 1)).map((coin) => coin.symbol);
  };
  const before = search();
  assert.equal(before.indexOf("SUSHI"), 4);
  try {
    installCoinCatalog(LISTED_COIN_ROWS.map((row) => (row.kind === "ecosystem" ? { ...row, verified_team: true } : row)));
    assert.deepEqual(search(), before);
  } finally {
    installCoinCatalog(LISTED_COIN_ROWS);
  }
});

test("ranking a ranked list changes nothing, so the browser can add its own rows", () => {
  const coins = [...["SUI", "suiTETHER", "BUCK", "HARBOR", "SOLO"].map(catalog), launch("SU", 1), launch("SUSHI", 2), launch("HARBOR", 3)];
  const once = order("su", ...coins);
  assert.deepEqual(order("su", ...once), once);
});
