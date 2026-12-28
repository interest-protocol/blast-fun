/*
 * The map of the money on the Portfolio page: one tile for one coin, as big as its share. A coin counts whole: what is
 * held and what waits in its limits and DCAs, so the tiles add up to the total. Plain data; `MoneyMap.tsx` draws it.
 */
import { NO_VALUE } from "@blast/core/web/format.ts";

import { type BoardItem, type BoardItems, canOpen, sumOf } from "./board-model.ts";
import { sumText } from "./trade-money.ts";

/** Everything the wallet has in one coin. */
export type CoinSum = Readonly<{
  /** The coin's type, or the presales' own id. */
  key: string;
  /** What a press opens: the coin as it is held, or its dearest order. */
  lead: BoardItem;
  items: BoardItems;
  /** Null when nothing in it has a price. */
  usd: number | null;
  /** Something in it has no price, or may be back in the wallet already: it is worth more than `usd`. */
  more: boolean;
  /** The part of it that waits in orders. */
  inOrders: number;
  limits: number;
  dcas: number;
}>;

/** The board's items by coin, the most money first; a coin without a price comes last. */
export function coinSums(items: BoardItems, valueOf: (item: BoardItem) => number | null): readonly CoinSum[] {
  const coins = new Map<string, BoardItem[]>();
  for (const item of items) {
    const key = canOpen(item) ? item.coinType : item.id;
    coins.set(key, [...coins.get(key) ?? [], item]);
  }
  return [...coins].map(([key, own]) => {
    const orders = own.filter(({ order }) => order !== null);
    return {
      key, items: own, lead: own.find(({ order }) => order === null) ?? own[0]!, ...sumOf(own.map(valueOf)), inOrders: sumOf(orders.map(valueOf)).usd ?? 0,
      limits: orders.filter(({ kind }) => kind === "limit").length, dcas: orders.filter(({ kind }) => kind === "dca").length,
    };
  }).sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));
}

/** The coins the list shows, each counted whole: also the small balance the list leaves out beside the coin's orders. */
export function shownSums({ all, items, addsOf, hasMore }: Readonly<{ all: BoardItems; items: BoardItems; addsOf: (item: BoardItem) => number | null; hasMore: (item: BoardItem) => boolean }>): readonly CoinSum[] {
  const shown = new Set(items.map(({ id }) => id));
  return coinSums(all, addsOf).filter((sum) => sum.items.some(({ id }) => shown.has(id))).map((sum) => sum.items.some(hasMore) ? { ...sum, more: true } : sum);
}

/** What every share is a part of. Null while something has no price: then no share is known. */
export function wholeOf(values: readonly (number | null)[]): number | null {
  const { usd, more } = sumOf(values);
  return more ? null : usd;
}

/** What a coin is worth in all. Without a sure figure it is unknown, which is not the same as a coin without a price. */
export function worthText(sum: CoinSum, { addsOf, valueOf }: Readonly<Record<"addsOf" | "valueOf", (item: BoardItem) => number | null>>, hidden: boolean): string {
  return sum.usd === null && !hidden && sum.items.some((item) => addsOf(item) === null && valueOf(item) !== null) ? NO_VALUE : sumText(sum, hidden);
}

/** Nothing of the coin is held: its price does not move this money yet. */
export const onlyOrders = ({ lead }: CoinSum) => lead.order !== null;

/** "2 limits, 1 DCA". */
export function ordersText({ limits, dcas }: Pick<CoinSum, "limits" | "dcas">): string {
  const count = (n: number, one: string) => n ? `${n} ${one}${n === 1 ? "" : "s"}` : "";
  return [count(limits, "limit"), count(dcas, "DCA")].filter(Boolean).join(", ");
}

/** "62%", and never "0%" for money that is there. */
export function shareText(share: number): string {
  if (share <= 0) return "0%";
  return share < 0.01 ? "<1%" : share > 0.99 && share < 1 ? ">99%" : `${Math.round(share * 100)}%`;
}

/** Up to this many tiles, and the smallest share that still gets one. Everything else stands in one line. */
const FEW = { most: 5, least: 0.045 }, MANY = { most: 9, least: 0.01 };
/** One coin with more than this takes the whole width: beside it the others would be slivers. */
const NEARLY_ALL = 0.8;

export type Split = Readonly<{ tiles: readonly CoinSum[]; rest: readonly CoinSum[] }>;

/** Which coins get a tile. `narrow`: a phone, or as little room. */
export function splitCoins(coins: readonly CoinSum[], narrow: boolean): Split {
  const total = coins.reduce((sum, { usd }) => sum + (usd ?? 0), 0);
  if (!(total > 0)) return { tiles: [], rest: coins };
  const { most, least } = narrow ? FEW : MANY;
  const share = ({ usd }: CoinSum) => (usd ?? 0) / total;
  const nearlyAll = coins.length > 1 && share(coins[0]!) > NEARLY_ALL;
  const real = coins.slice(0, most).filter((coin) => share(coin) >= least);
  // Many coins of about the same size: none is a real part, and still the biggest ones are where the money is.
  const spread = real.reduce((all, coin) => all + share(coin), 0) < 0.5;
  const count = nearlyAll ? 1 : spread ? Math.min(most, coins.filter(({ usd }) => (usd ?? 0) > 0).length) : real.length;
  return { tiles: coins.slice(0, count), rest: coins.slice(count) };
}

export type Box = Readonly<{ x: number; y: number; w: number; h: number }>;

const sum = (values: readonly number[]) => values.reduce((all, value) => all + value, 0);

/** The areas: true to the shares, but a small tile is drawn big enough to read, at the big ones' cost. */
function areasOf(values: readonly number[], part: number, most: number): readonly number[] {
  const all = sum(values), least = part * all, largest = most * all;
  const sizes = values.map((value) => Math.max(value, least));
  if (sizes.length < 2 || sizes[0]! <= largest) return sizes;
  const others = (all - largest) / sum(sizes.slice(1));
  return sizes.map((size, at) => at ? size * others : largest);
}

type Shape = Readonly<{ /** How much wider than high a tile likes to be. */ wide: number; /** From how wide a place on the next tiles stand in a column. */ turn: number; /** The first one takes a row of its own. */ first: boolean }>;

/** How far the worst tile of a row or column is from the shape it likes. */
function thinnest(row: readonly number[], scale: number, side: number, column: boolean, wide: number): number {
  const depth = sum(row) * scale / side;
  return Math.max(...row.map((area) => {
    const length = area * scale / depth;
    const [w, h] = column ? [depth, length] : [length, depth];
    return Math.max(w / (h * wide), h * wide / w);
  }));
}

/** The tiles of one row or column, side by side from the place's corner. */
function rowBoxes(row: readonly number[], { x, y }: Box, scale: number, depth: number, column: boolean): readonly Box[] {
  let along = 0;
  return row.map((area) => {
    const length = area * scale / depth, from = along;
    along += length;
    return column ? { x, y: y + from, w: depth, h: length } : { x: x + from, y, w: length, h: depth };
  });
}

/** Squarified: each row or column takes tiles for as long as that makes them no thinner. */
function layOut(areas: readonly number[], width: number, height: number, { wide, turn, first }: Shape): readonly Box[] {
  const boxes: Box[] = [];
  let place: Box = { x: 0, y: 0, w: width, h: height };
  while (boxes.length < areas.length) {
    const left = areas.slice(boxes.length), { x, y, w, h } = place;
    if (left.length === 1) return [...boxes, place];
    const scale = w * h / sum(left);
    const alone = first && boxes.length === 0;
    const column = !alone && w > h * turn;
    const side = column ? h : w;
    const worst = (count: number) => thinnest(left.slice(0, count), scale, side, column, wide);
    let count = 1;
    while (!alone && count < left.length && worst(count + 1) <= worst(count)) count++;
    const row = left.slice(0, count), depth = sum(row) * scale / side;
    boxes.push(...rowBoxes(row, place, scale, depth, column));
    place = column ? { x: x + depth, y, w: w - depth, h } : { x, y: y + depth, w, h: h - depth };
  }
  return boxes;
}

/** Between two tiles. */
export const GAP = 6;
/** The lowest tile that shows its two lines whole, which is also the smallest easy press. */
const LOWEST = 44;
/** The slimmest tile that shows a short name beside nothing else. */
const SLIMMEST = 80;

export function mapHeight(count: number, narrow: boolean): number {
  if (count === 1) return narrow ? 200 : 260;
  return narrow ? count < 4 ? 300 : 360 : 400;
}

/** The tiles' places, in the order of `values` (the biggest first): of a few ways to lay them out, the one whose worst tile reads best. */
export function placeTiles(values: readonly number[], width: number, narrow: boolean): readonly Box[] {
  if (!values.length || width <= 0) return [];
  const height = mapHeight(values.length, narrow);
  const [enoughWidth, enoughHeight] = [narrow ? 120 : 150, 92];
  const worst = (boxes: readonly Box[]) => Math.max(...boxes.map(({ w, h }) => Math.max(w / h / 3, 1.35 * h / w, enoughWidth / w * 1.3, enoughHeight / h * 1.3)));
  const laid = (least: number) => {
    const areas = areasOf(values, least, narrow ? 0.72 : 0.84);
    const ways = [1.1, 1.4, 1.8, 2.2, 2.8].flatMap((wide) => [0.7, 1, 1.4, 1.9].map((turn) => layOut(areas, width + GAP, height + GAP, { wide, turn, first: narrow && values.length > 1 })));
    return ways.reduce((a, b) => worst(b) < worst(a) ? b : a);
  };
  // Two lines of words must stand whole in every tile: when they do not, the smallest tiles get more room.
  const least = narrow ? 0.11 : 0.03;
  const tries = [1, 1.5, 2, 2.5, 3].map((more) => laid(least * more));
  const best = tries.find((boxes) => boxes.every(({ w, h }) => w >= SLIMMEST + GAP && h >= LOWEST + GAP)) ?? tries.at(-1)!;
  return best.map(({ x, y, w, h }) => ({ x, y, w: w - GAP, h: h - GAP }));
}

/** The map as it stands: which coins have a tile, and the share each was drawn at. */
export type Drawn = Readonly<{ tiles: readonly string[]; shares: readonly number[] }>;
/** Always this same one: a page that keeps the map it drew must not see a new one each time. */
const NOTHING_DRAWN: Drawn = { tiles: [], shares: [] };
/** So far a share may move before the tiles are drawn again. */
const MOVED = 0.03;

/** Prices move all the time and the tiles do not: the map is drawn again only for other coins, or once a share is clearly another one. */
export function keptMap(held: Drawn | null, coins: readonly CoinSum[], split: Split): Drawn {
  const total = coins.reduce((all, { usd }) => all + (usd ?? 0), 0);
  const shareOf = (key: string) => (coins.find((coin) => coin.key === key)?.usd ?? 0) / total;
  if (!(total > 0) || !split.tiles.length) return NOTHING_DRAWN;
  if (held) {
    const kept = new Set(held.tiles), listed = new Set(coins.map(({ key }) => key));
    // The last tile and the first in the line may stand at the same share: they do not take turns.
    const same = held.tiles.length === split.tiles.length && held.tiles.every((key, at) => listed.has(key) && Math.abs(shareOf(key) - held.shares[at]!) < MOVED)
      && split.tiles.every(({ key, usd }) => kept.has(key) || (usd ?? 0) / total - Math.min(...held.tiles.map(shareOf)) < MOVED / 3);
    if (same) return held;
  }
  return { tiles: split.tiles.map(({ key }) => key), shares: split.tiles.map(({ usd }) => (usd ?? 0) / total) };
}
