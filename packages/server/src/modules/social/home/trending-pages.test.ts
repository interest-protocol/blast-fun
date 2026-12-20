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
