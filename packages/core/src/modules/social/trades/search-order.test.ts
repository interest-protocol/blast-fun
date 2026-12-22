import assert from "node:assert/strict";
import test from "node:test";

import { CORE_COINS } from "../portfolio/core-coins.ts";
import { realCoinsFirst, type RankedCoin } from "./search-order.ts";

const catalog = (symbol: string) => CORE_COINS.find((coin) => coin.symbol === symbol)!;
const launch = (symbol: string, n: number, more: object = {}) => ({ symbol, name: symbol, coinType: `0x${String(n).padStart(64, "0")}::coin::COIN`, ...more });
const order = (term: string, ...coins: RankedCoin[]) => realCoinsFirst(coins, term, (coin) => coin);

test("a copy never stands above the coin it copies, however much it trades", () => {
  for (const symbol of ["HIPPO", "USDC"]) {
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
  const [first, second, third, copied] = ["SUI", "suiUSDT", "suiUSDe", "suiETH"].map(catalog);
  const copy = launch("suiETH", 4);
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
  // ONE's name, "Just One Sui", holds the term; its community is verified. MANIFEST's team is.
  const [sui, usdt, usde, eth, one, manifest] = ["SUI", "suiUSDT", "suiUSDe", "suiETH", "ONE", "MANIFEST"].map(catalog);
  assert.deepEqual(order("su", sui!, usdt!, usde!, eth!, one!).slice(0, 2), [sui, one]);
  const launched = launch("INFEST", 1);
  assert.deepEqual(order("nifes", usdt!, usde!, eth!, launched, manifest!), [manifest, usdt, usde, launched, eth]);
});

test("ranking a ranked list changes nothing, so the browser can add its own rows", () => {
  const coins = [...["SUI", "suiUSDT", "suiUSDe", "suiETH", "ONE"].map(catalog), launch("SU", 1), launch("SUSHI", 2), launch("suiETH", 3)];
  const once = order("su", ...coins);
  assert.deepEqual(order("su", ...once), once);
});
