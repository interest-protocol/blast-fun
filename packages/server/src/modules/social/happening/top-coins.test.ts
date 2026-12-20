import assert from "node:assert/strict";
import test from "node:test";
import { CORE_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { HappeningCoin } from "@blast/core/modules/social/contracts/happening.ts";
import { rankTopCoins } from "@blast/server/modules/social/happening/top-coins.ts";

const coin = (key: string, buyers: number | null, holders: number | null, change: number | null = null): HappeningCoin => ({
  coin_type: key, presale_id: key === "sui" ? null : key, name: key, symbol: key, icon_url: null, price_usd: "1",
  change_24h_bps: change, buyers_24h: buyers, holders,
});
const trending = (...coins: HappeningCoin[]) => rankTopCoins(coins).trending.map((row) => row.coin_type);

test("Trending scores buyers over holders plus 100; Gainers excludes unknown, flat and negative moves", () => {
  // 20/200, 15/110, SUI without counts, 0, 5/105.
  const read = rankTopCoins([coin("large", 20, 100, -100), coin("small", 15, 10, 300), coin("sui", null, null, 500), coin("zero", 0, 0, null), coin("flat", 5, 5, 0)]);
  assert.deepEqual(read.trending.map((row) => row.coin_type), ["small", "large", "flat", "zero", "sui"]);
  assert.deepEqual(read.gainers.map((row) => row.coin_type), ["sui", "small"]);
  assert.deepEqual(rankTopCoins([]), { trending: [], gainers: [] });
  const many = rankTopCoins(Array.from({ length: 60 }, (_, i) => coin(String(i), i, 10, i)));
  assert.equal(many.trending.length, 50);
  assert.equal(many.gainers.length, 50);
});

test("community Trending fills its limit after excluding majors and leaves Gainers intact", () => {
  const major = ["DEEP", "CETUS", "WAL", "NAVX", "hashiBTC", "WBTC", "SUI"]
    .map(symbol => coin(CORE_COINS.find(c => c.symbol === symbol)!.coinType, 100, 100, 500));
  const others = Array.from({ length: 50 }, (_, i) => coin(String(i), 6, 10));
  const all = [...major, ...others];
  const filtered = rankTopCoins(all, true);
  assert.deepEqual(filtered.trending, rankTopCoins(others).trending);
  assert.deepEqual(filtered.gainers, major.toSorted((a, b) => a.coin_type.localeCompare(b.coin_type)));
  assert.equal(rankTopCoins(all).trending[0]?.buyers_24h, 100);
});

test("Four buyers score nothing and five do", () => {
  assert.deepEqual(trending(coin("a_four", 4, 4), coin("b_none", 0, 900), coin("c_five", 5, 5_000)), ["c_five", "a_four", "b_none"]);
});

test("Ten new holders do not outrank a larger coin with a better score", () => {
  // Every holder of the new coin bought today (10/110); the larger coin's 60 of 400 score more (60/500).
  assert.deepEqual(trending(coin("a_new", 10, 10), coin("b_larger", 60, 400)), ["b_larger", "a_new"]);
});

test("Equal scores rank by coin type, whatever order the rows come in", () => {
  // 10/200 and 20/400 are equal scores of different counts; the last two score 0.
  const coins = [coin("d", 1, 900), coin("b", 20, 300), coin("c", 4, 0), coin("a", 10, 100)];
  assert.deepEqual(trending(...coins), ["a", "b", "c", "d"]);
  assert.deepEqual(trending(...coins.toReversed()), ["a", "b", "c", "d"]);
});
