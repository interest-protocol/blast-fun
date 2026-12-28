import assert from "node:assert/strict";
import test from "node:test";

import type { BoardItem } from "./board-model.ts";
import { type CoinSum, coinSums, GAP, keptMap, mapHeight, onlyOrders, ordersText, placeTiles, shareText, shownSums, splitCoins, wholeOf, worthText } from "./money-map.ts";

const item = (id: string, kind: BoardItem["kind"], coinType: string): BoardItem => ({ id, kind, coinType, order: kind === "limit" || kind === "dca" ? { id } as BoardItem["order"] : null });
const coins = (...usd: (number | null)[]): readonly CoinSum[] => usd.map((value, at) => {
  const lead = item(`c${at}`, "coin", `c${at}`);
  return { key: lead.id, lead, items: [lead], usd: value, more: value === null, inOrders: 0, limits: 0, dcas: 0 };
});
const values = (sums: readonly CoinSum[]) => sums.map(({ usd }) => usd);

test("a coin counts whole: what is held and what waits in its orders, and nothing twice", () => {
  const worth: Record<string, number | null> = { a: 100, l1: 40, l2: 60, d1: 500, usdc: 25, presales: 70, x: null };
  const items = [item("d1", "dca", "b"), item("a", "coin", "a"), item("presales", "presale", ""), item("l2", "limit", "a"), item("l1", "limit", "a"), item("usdc", "cash", "usdc"), item("x", "coin", "x")];
  const sums = coinSums(items, ({ id }) => worth[id] ?? null);
  assert.deepEqual(sums.map(({ key, usd, inOrders }) => [key, usd, inOrders]), [["b", 500, 500], ["a", 200, 100], ["presales", 70, 0], ["usdc", 25, 0], ["x", null, 0]]);
  assert.deepEqual(sums.map(({ lead }) => lead.id), ["d1", "a", "presales", "usdc", "x"], "a press opens the coin itself, or its order");
  assert.deepEqual(sums.map(onlyOrders), [true, false, false, false, false]);
  assert.equal(ordersText(sums[1]!), "2 limits");
  assert.equal(ordersText({ limits: 1, dcas: 2 }), "1 limit, 2 DCAs");
});

test("a small balance the list hides still counts in its coin", () => {
  const worth: Record<string, number> = { half: 40, order: 10, usdc: 50, dust: 1 };
  const all = [item("half", "coin", "half"), item("order", "limit", "half"), item("usdc", "cash", "usdc"), item("dust", "coin", "dust")];
  const sums = shownSums({ all, items: [all[1]!, all[2]!], addsOf: ({ id }) => worth[id]!, hasMore: () => false });
  assert.deepEqual(sums.map(({ key, usd }) => [key, usd]), [["half", 50], ["usdc", 50]], "half of it, not a tenth; and a coin that is hidden whole stays out");
});

test("no share is known while something has no price", () => {
  assert.equal(wholeOf([60, 40]), 100);
  assert.equal(wholeOf([60, null]), null);
});

test("a coin with a part that has no price is worth more than its figure", () => {
  const [sum] = coinSums([item("a", "coin", "a"), item("l1", "limit", "a")], ({ id }) => id === "l1" ? 100 : null);
  assert.deepEqual([sum!.usd, sum!.more], [100, true]);
  const read = { addsOf: () => null, valueOf: () => null };
  assert.equal(worthText(sum!, read, false), "$100+");
  assert.equal(worthText({ ...sum!, usd: null }, read, false), "Unpriced");
  assert.equal(worthText({ ...sum!, usd: null }, { ...read, valueOf: () => 40 }, false), "—", "money that may be back in the wallet is not without a price");
  assert.doesNotMatch(worthText({ ...sum!, usd: null }, { ...read, valueOf: () => 40 }, true), /[$—\d]/);
});

test("many coins of one size: the first ones have a tile, though none is a real part", () => {
  const split = splitCoins(coins(...Array.from({ length: 23 }, () => 10)), true);
  assert.deepEqual([split.tiles.length, split.rest.length], [5, 18]);
  assert.equal(splitCoins(coins(...Array.from({ length: 150 }, () => 10), null), false).tiles.length, 9);
});

test("a share is never told as nothing, nor as everything, while there is more", () => {
  assert.deepEqual([0, 0.0001, 0.01, 0.624, 0.996, 1].map(shareText), ["0%", "<1%", "1%", "62%", ">99%", "100%"]);
});

test("forty coins: nine tiles and one line on a computer, five and one on a phone", () => {
  const many = coins(9200, 6100, 4850, 3300, 2700, 2250, 1400, 1150, 980, 610, ...Array.from({ length: 30 }, (_, at) => 320 * 0.83 ** at));
  for (const [narrow, tiles] of [[false, 9], [true, 5]] as const) {
    const split = splitCoins(many, narrow);
    assert.equal(split.tiles.length, tiles);
    assert.equal(split.rest.length, 40 - tiles);
  }
});

test("one coin with nearly everything stands alone, the others in the line", () => {
  assert.deepEqual(values(splitCoins(coins(95, 2.1, 1.5, 0.9), false).tiles), [95]);
  assert.deepEqual(values(splitCoins(coins(79, 21), false).tiles), [79, 21]);
  assert.deepEqual(values(splitCoins(coins(4280), true).tiles), [4280]);
});

test("a coin without a price has no tile and stays in the line; no price at all, no map", () => {
  const split = splitCoins(coins(60, 40, null), false);
  assert.deepEqual([values(split.tiles), values(split.rest)], [[60, 40], [null]]);
  assert.deepEqual(splitCoins(coins(null, null), false).tiles, []);
  assert.deepEqual(splitCoins([], true), { tiles: [], rest: [] });
});

for (const [name, usd] of Object.entries({
  usual: [72000, 18369, 17365, 2400, 1760, 1751], even: Array.from({ length: 9 }, () => 1), steep: [70, 20, 5, 3, 1, 1], two: [50, 50], one: [1], "nearly 80": [79, 12, 9], long: [40, 20, 12, 9, 7, 5, 3, 2, 2], "one small beside two big": [62, 33, 3],
})) for (const [width, narrow] of [[288, true], [358, true], [398, true], [600, false], [700, false], [1100, false], [1142, false], [1800, false]] as const) {
  test(`${name} at ${width}: the tiles fill the map, never overlap and stay big enough to read`, (t) => {
    const tiles = splitCoins(coins(...usd), narrow).tiles.map((coin) => coin.usd!);
    const boxes = placeTiles(tiles, width, narrow), height = mapHeight(tiles.length, narrow);
    assert.equal(boxes.length, tiles.length);
    const area = boxes.reduce((all, { w, h }) => all + (w + GAP) * (h + GAP), 0);
    assert.ok(Math.abs(area - (width + GAP) * (height + GAP)) < 1, "no hole");
    for (const { x, y, w, h } of boxes) {
      assert.ok(x >= -0.01 && y >= -0.01 && x + w <= width + 0.01 && y + h <= height + 0.01, "inside the map");
      if (w < 90 || h < 48) t.diagnostic(`${Math.round(w)} x ${Math.round(h)}`);
      assert.ok(w >= 80 && h >= 44, `${w} x ${h}`);
    }
    for (const a of boxes) for (const b of boxes) assert.ok(a === b || a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01, "no overlap");
  });
}

test("prices that move a little leave the map alone; another coin or a clear move draws it again", () => {
  const first = coins(60, 30, 10);
  const held = keptMap(null, first, splitCoins(first, false));
  const nudged = coins(61, 29.5, 10);
  assert.equal(keptMap(held, nudged, splitCoins(nudged, false)), held);
  const moved = coins(90, 30, 20);
  assert.notEqual(keptMap(held, moved, splitCoins(moved, false)), held);
  const more = coins(60, 30, 10, 9);
  assert.equal(keptMap(held, more, splitCoins(more, false)).tiles.length, 4);
});

test("two coins at the edge of the line do not take turns", () => {
  const at = (last: number, next: number) => coins(40, 20, 12, 10, last, next).map((coin, n) => ({ ...coin, key: n === 4 ? (last === 9 ? "p" : "q") : n === 5 ? (last === 9 ? "q" : "p") : coin.key }));
  const held = keptMap(null, at(9, 8.9), splitCoins(at(9, 8.9), true));
  assert.equal(held.tiles.at(-1), "p");
  assert.equal(keptMap(held, at(8.95, 8.9), splitCoins(at(8.95, 8.9), true)), held);
});

test("a wallet without money keeps one and the same empty map", () => {
  const empty = keptMap(null, [], splitCoins([], false));
  assert.deepEqual(empty, { tiles: [], shares: [] });
  assert.equal(keptMap(empty, [], splitCoins([], false)), empty, "or the page would draw forever");
});
