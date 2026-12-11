import assert from "node:assert/strict";
import test from "node:test";

import { PROMOTION_SPOTS } from "@blast/core/modules/social/contracts/promotions.ts";
import { decodeHomeCursor, pageOf, type Rankable } from "@blast/server/modules/social/home/rank.ts";

/**
 * Trending's paid spots on a real page: who sits where, and that paging over
 * them never repeats a coin and never skips one.
 */
const idle = { breadth: 0, activity: 0, recency: 0, volume: 0 };
/** Twenty coins, `coin-01` best: the score falls as the number rises. */
const coins: readonly Rankable[] = Array.from({ length: 20 }, (_, index) => ({
  coinType: `coin-${String(index + 1).padStart(2, "0")}`,
  score: 10_000 - index,
  inputs: { ...idle, breadth: 3, volume: 100 },
  latestMs: 1_000 - index,
  launchedMs: null,
}));
const keyOf = (candidate: Rankable) => candidate.coinType;
const lift = (...promoted: string[]) => ({ promoted, keyOf });
const keys = (page: readonly Rankable[]) => page.map(keyOf);

test("the coins that paid sit at two to five, and the best coin keeps the top", () => {
  const { page } = pageOf(coins, "relevant", null, 10, 1, lift("coin-19", "coin-12", "coin-20"));
  assert.deepEqual(keys(page), [
    "coin-01", "coin-19", "coin-12", "coin-20", "coin-02",
    "coin-03", "coin-04", "coin-05", "coin-06", "coin-07",
  ]);
  assert.deepEqual([...PROMOTION_SPOTS], [2, 3, 4, 5]);
});

test("paging over the paid spots shows every coin once", () => {
  const promoted = lift("coin-19", "coin-12", "coin-20", "coin-15");
  const seen: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const result = pageOf(coins, "relevant", cursor === null ? null : decodeHomeCursor(cursor, "relevant"), 5, 1, promoted);
    seen.push(...keys(result.page));
    cursor = result.nextCursor;
    pages += 1;
  } while (cursor !== null && pages < 20);
  assert.equal(new Set(seen).size, seen.length, `no coin twice: ${seen.join(", ")}`);
  assert.deepEqual([...seen].sort(), coins.map(keyOf).sort(), "every coin shows exactly once");
  assert.deepEqual(seen.slice(0, 5), ["coin-01", "coin-19", "coin-12", "coin-20", "coin-15"]);
});

test("numbered pages over the paid spots skip nothing", () => {
  const promoted = lift("coin-19", "coin-12", "coin-20", "coin-15");
  const first = pageOf(coins, "relevant", null, 10, 1, promoted);
  const second = pageOf(coins, "relevant", null, 10, 2, promoted);
  const seen = [...keys(first.page), ...keys(second.page)];
  assert.equal(new Set(seen).size, seen.length, `no coin twice: ${seen.join(", ")}`);
  assert.deepEqual(keys(second.page)[0], "coin-07", "the second page starts where the first stopped");
  assert.equal(first.total, coins.length, "a lift never changes how many coins there are");
  assert.equal(first.pages, 2);
});

test("a short page is ranked as it always was: there is no room to arrange the spots", () => {
  const plain = pageOf(coins, "relevant", null, 4, 1);
  const promoted = pageOf(coins, "relevant", null, 4, 1, lift("coin-19"));
  assert.deepEqual(keys(promoted.page), keys(plain.page));
});

test("without a paid spot the page is exactly what it was", () => {
  const plain = pageOf(coins, "relevant", null, 10, 1);
  assert.deepEqual(keys(pageOf(coins, "relevant", null, 10, 1, lift()).page), keys(plain.page));
  assert.deepEqual(keys(pageOf(coins, "relevant", null, 10, 1, lift("coin-99")).page), keys(plain.page),
    "a coin this list does not hold changes nothing");
});
