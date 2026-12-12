import assert from "node:assert/strict";
import test from "node:test";

import { HOME_DEFAULT_QUERY, type HomeQuery } from "@blast/core/modules/social/contracts/home.ts";
import { HOME_TRENDING_SEED_QUERY } from "@blast/core/modules/social/contracts/home-trending-seed.ts";
import { PROMOTION_SPOTS } from "@blast/core/modules/social/contracts/promotions.ts";
import { promotedLift } from "@blast/server/modules/social/home/coins.ts";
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
    const decoded = cursor === null ? null : decodeHomeCursor(cursor, "relevant");
    const read = pageOf(coins, "relevant", decoded, 5, 1, promoted);
    seen.push(...keys(read.page));
    cursor = read.nextCursor as string | null;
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

test("a promoted coin that earned a place inside the spots is never pushed out of it", () => {
  // coin-03 ranks third on its own and also paid. Another payer takes the free
  // spot 2, and coin-03 stays at 3 — the place it earned and paid for. The
  // coin it keeps ahead of, coin-02, moves down instead: an unpaid row always
  // gives way before a paid one does.
  const { page } = pageOf(coins, "relevant", null, 10, 1, lift("coin-03", "coin-12"));
  assert.deepEqual(keys(page).slice(0, 5), ["coin-01", "coin-12", "coin-03", "coin-02", "coin-04"]);

  // coin-05 holds the last paid spot on its own, so it stays at 5 while a
  // second payer takes 2. Pinning it is the point: letting the rows below it
  // shift up would push a coin that paid out of the paid five.
  const held = pageOf(coins, "relevant", null, 10, 1, lift("coin-05", "coin-15")).page;
  assert.deepEqual(keys(held).slice(0, 6), ["coin-01", "coin-15", "coin-02", "coin-03", "coin-05", "coin-04"]);

  // Three payers, one of them already at two: nobody who paid leaves the five.
  const three = pageOf(coins, "relevant", null, 10, 1, lift("coin-02", "coin-17", "coin-18")).page;
  assert.deepEqual(keys(three).slice(0, 5), ["coin-01", "coin-02", "coin-17", "coin-18", "coin-03"]);

  // Every page still shows each coin exactly once.
  for (const promoted of [lift("coin-03", "coin-12"), lift("coin-02", "coin-17", "coin-18")]) {
    const all = pageOf(coins, "relevant", null, 20, 1, promoted).page;
    assert.deepEqual([...keys(all)].sort(), coins.map(keyOf).sort());
  }
});

test("the paid spots apply to the lists Home actually opens on, and to nothing else", () => {
  const live = [{ coinKey: "coin-12", startedAtMs: 1, endsAtMs: 2 }] as const;
  const applies = (query: Partial<HomeQuery>) =>
    promotedLift({ ...HOME_DEFAULT_QUERY, ...query } as HomeQuery, live) !== undefined;

  // The two orders Home arrives on. The app Home's Trending asks `trending`
  // (HOME_TRENDING_SEED_QUERY, the publisher's document and the live rank);
  // the older Home asks `relevant`. Missing either one means a buyer pays and
  // their coin moves nowhere.
  assert.equal(HOME_TRENDING_SEED_QUERY.sort, "trending", "the seed query's sort is what Home asks for");
  assert.equal(applies({ sort: "trending" }), true);
  assert.equal(applies({ sort: "relevant" }), true);
  assert.equal(applies({}), true);

  // A trader's own order, and a single lane, are not for sale. The Graduated
  // column asks for the default sort of one stage, so the stage has to be
  // checked as closely as the sort.
  for (const sort of ["newest", "held", "progress", "market_cap", "last_trade"] as const)
    assert.equal(applies({ sort }), false, `${sort} is the trader's order`);
  for (const stage of ["new", "almost", "graduated"] as const)
    assert.equal(applies({ stage }), false, `the ${stage} lane is not for sale`);

  // Nor is a filtered list.
  assert.equal(applies({ minParticipants: 5 }), false);
  assert.equal(applies({ age: "24h" }), false);
  assert.equal(applies({ tradable: true }), false);
  assert.equal(applies({ knownDeployer: true }), false);

  // Nothing paid, nothing lifted.
  assert.equal(promotedLift(HOME_DEFAULT_QUERY as HomeQuery, []), undefined);
  assert.equal(promotedLift(HOME_DEFAULT_QUERY as HomeQuery, undefined), undefined);
});

test("a keeper pinned at the last paid spot costs no row on the pages after it", () => {
  // `coin-05` paid and already sits inside the spots, so it keeps the place it
  // earned; `coin-15` paid from further down and is lifted to a free one. Both
  // sit on the first page, and `coin-04` is pushed off the end of it. The page
  // after owes `coin-04` its place: counting only the lifted coin would start
  // one row too late and lose it.
  const promoted = lift("coin-05", "coin-15");
  const first = pageOf(coins, "relevant", null, 5, 1, promoted);
  assert.deepEqual(keys(first.page), ["coin-01", "coin-15", "coin-02", "coin-03", "coin-05"]);

  assert.ok(first.nextCursor, "a page with more behind it carries a cursor");
  const cursor = decodeHomeCursor(first.nextCursor, "relevant");
  const next = pageOf(coins, "relevant", cursor, 5, 1, promoted);
  assert.deepEqual(keys(next.page), ["coin-04", "coin-06", "coin-07", "coin-08", "coin-09"],
    "the row the keeper displaced is the first one on the next page, not a gap");

  // A numbered page two shows the same rows as following the cursor, and no
  // coin twice: whichever way a trader pages, the list is the same list.
  const numbered = pageOf(coins, "relevant", null, 5, 2, promoted);
  assert.deepEqual(keys(numbered.page), keys(next.page));
  const seen = [...keys(first.page), ...keys(next.page)];
  assert.equal(new Set(seen).size, seen.length, "no coin is shown twice");
});
