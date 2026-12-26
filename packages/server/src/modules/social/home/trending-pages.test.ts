import assert from "node:assert/strict";
import test from "node:test";
import { createReadCache, type SharedPublicRead } from "../read-cache.ts";
import { parseHomeQuery, type Rankable } from "./rank.ts";
import { createTrendingPages, trendingPosition } from "./trending-pages.ts";

const coin = (coinType: string, fdvUsd: number): Rankable => ({
  coinType, fdvUsd, score: 0, inputs: { breadth: 0, activity: 0, recency: 0, volume: 0 }, latestMs: null, launchedMs: null,
});
const initial = ["a", "b", "c", "d", "e"].map((id, i) => coin(id, 50 - i));
const query = parseHomeQuery(new URLSearchParams("sort=trending&limit=2&community_only=1"));
const ids = (rows: readonly Rankable[]) => rows.map(row => row.coinType);

test("Trending crosses API instances and price refreshes without losing risers or repeating fallers", async () => {
  let now = 1_800_000_000_000;
  const cache = createReadCache<unknown>(300_000, 10, () => now);
  const shared: SharedPublicRead = <T>(key: string, load: () => Promise<T>) => cache.read(key, load) as Promise<T>;
  const read = createTrendingPages(shared, () => now);
  const first = await read(initial, query, "scope", null);
  assert.deepEqual(ids(first.page), ["a", "b"]);
  assert.ok(first.nextCursor && first.nextCursor.length < 400);
  const position = trendingPosition(first.nextCursor);
  assert.ok(position);
  now += 11_000;
  const live = [coin("c", 100), coin("d", 80), coin("a", 39), coin("b", 38), coin("e", 30), coin("new", 200)];
  const other = createTrendingPages(shared, () => now);
  const second = await other(live, query, "scope", position);
  assert.deepEqual(ids(second.page), ["c", "d"]);
  assert.equal(second.page[0]?.fdvUsd, 100);
  assert.deepEqual([second.total, second.pages, second.ranked], [5, 3, 0]);
  const third = await read(initial, query, "scope", trendingPosition(second.nextCursor));
  assert.deepEqual(ids(third.page), ["e"]);
  assert.equal(third.nextCursor, null);
  assert.deepEqual(ids((await read(live, query, "scope", null)).page), ["new", "c"]);
  await assert.rejects(read(live, { ...query, window: "1m" }, "scope", position), { code: "invalid_parameter" });
  await assert.rejects(read(live, query, "other", position), { code: "invalid_parameter" });
  now += 310_000;
  await assert.rejects(read(live, query, "scope", position), { code: "invalid_parameter" });
});

test("Trending skips newly ineligible rows, including after a numbered page, and rejects broken cursors", async () => {
  const read = createTrendingPages();
  const first = await read(initial, { ...query, limit: 1, page: 2 }, "scope", null);
  assert.deepEqual(ids(first.page), ["b"]);
  assert.throws(() => trendingPosition(first.nextCursor + "x"), { code: "invalid_parameter" });
  const next = await read(initial.filter(row => row.coinType !== "c"), query, "scope", trendingPosition(first.nextCursor));
  assert.deepEqual(ids(next.page), ["d", "e"]);
  assert.equal(next.nextCursor, null);
  assert.equal(trendingPosition("old-keyset"), null);
});

test("daily gain sorts strictly above $1K by signed change and the rest by volume across pages", async () => {
  const daily = parseHomeQuery(new URLSearchParams("sort=trending&window=24h&daily_gainers=1&limit=3"));
  assert.equal(daily.dailyGainers, true);
  assert.throws(() => parseHomeQuery(new URLSearchParams("sort=trending&daily_gainers=1&cursor=legacy")), { code: "invalid_parameter" });
  assert.throws(() => parseHomeQuery(new URLSearchParams("daily_gainers=oops")), { code: "invalid_parameter" });
  for (const other of ["window=1h&sort=trending", "sort=newest"]) {
    assert.equal(parseHomeQuery(new URLSearchParams(other + "&daily_gainers=1")).dailyGainers, undefined);
  }
  const row = (id: string, volume: number, gain: number | null) => {
    const base = coin(id, 50);
    return { ...base, inputs: { ...base.inputs, volume }, gain };
  };
  const rows = [
    row("tiny", 30, 80_000), row("loss", 5000, -180), row("unpriced", 9000, null), row("exact", 1000, 60_000),
    row("flat", 4000, 0), row("leader", 1000.01, 910), row("tie", 3000, 600), row("larger", 3200, 600),
  ];
  const read = createTrendingPages();
  const first = await read(rows, daily, "scope", null, r => r.gain);
  assert.deepEqual(ids(first.page), ["leader", "larger", "tie"]);
  const cursor = trendingPosition(first.nextCursor);
  assert.ok(cursor);
  const legacy = { ...daily, dailyGainers: undefined };
  await assert.rejects(read(rows, legacy, "scope", cursor), { code: "invalid_parameter" });
  assert.deepEqual(ids((await read(rows, legacy, "scope", null)).page), ["unpriced", "loss", "flat"]);
  const second = await read(rows, daily, "scope", cursor, () => assert.fail("continuation must reuse the snapshot"));
  assert.deepEqual(ids(second.page), ["flat", "loss", "unpriced"]);
  const last = await read(rows, daily, "scope", trendingPosition(second.nextCursor));
  assert.deepEqual(ids(last.page), ["exact", "tiny"]);
  assert.equal(last.nextCursor, null);
});

test("paid coins sit at 2 to 5 under the earned first place, and later pages keep those seats", async () => {
  const read = createTrendingPages();
  const rows = ["a", "b", "c", "d", "e", "f", "g"].map((id, i) => coin(id, 50 - i));
  const page = (paid: readonly string[], limit = 3, position: ReturnType<typeof trendingPosition> = null) =>
    read(rows, { ...query, limit }, "scope", position, undefined, paid);
  const first = await page(["g", "e"]);
  assert.deepEqual([ids(first.page), first.start, first.total], [["a", "g", "e"], 0, 7]);
  // The day ends between two pages: the traversal keeps its seats, so no coin repeats or goes missing.
  const second = await page([], 3, trendingPosition(first.nextCursor));
  assert.deepEqual([ids(second.page), second.start], [["b", "c", "d"], 3]);
  // A paid coin that earned first keeps it, and one that is not listed changes nothing.
  assert.deepEqual(ids((await page(["a"], 7)).page), ["a", "b", "c", "d", "e", "f", "g"]);
  assert.deepEqual(ids((await page(["gone"], 7)).page), ["a", "b", "c", "d", "e", "f", "g"]);
});
