/*
 * The Portfolio page's board: every DCA, limit and coin of the wallet as one row of items, and the words each is told in.
 * Plain data only. `use-board.ts` reads what it needs, and the lists, the side card and the phone draw it.
 */
import { atomsValue, HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { chartNumber } from "#web/components/charts/chart-price.ts";
import type { DcaOrder } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { orderPrices, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { capText, everySpan } from "#web/components/launchpad/trade/orders/order-math.ts";
import { compactFigure } from "#web/lib/market-format.ts";

export const BOARD_KINDS = ["dca", "limit", "coin"] as const;
export type BoardKind = (typeof BOARD_KINDS)[number];
export const BOARD_NAMES: Readonly<Record<BoardKind, string>> = { dca: "DCAs", limit: "Limits", coin: "Coins" };
export const ITEM_NAMES: Readonly<Record<BoardKind, string>> = { dca: "DCA", limit: "Limit", coin: "Coin" };

export type BoardItem = Readonly<{
  id: string;
  kind: BoardKind;
  /** The coin it is about, in its one spelling (`coinKey`). */
  coinType: string;
  /** Null for a coin held. */
  order: Order | null;
}>;
export type BoardLists = Readonly<Record<BoardKind, readonly BoardItem[]>>;

const all = (lists: BoardLists) => BOARD_KINDS.flatMap((kind) => lists[kind]);

/**
 * What the page is on: the item pressed, or, once that is gone or the page moved to another coin, the first one about the
 * page's coin. Null for a coin the wallet has nothing in.
 */
export function chosenItem(lists: BoardLists, picked: string | null, coinType: string | null): BoardItem | null {
  const about = all(lists).filter((item) => item.coinType === coinType);
  return about.find(({ id }) => id === picked) ?? about[0] ?? null;
}

/** The next item over all three lists, and round again. With nothing chosen the walk starts at its first or last item. */
export function steppedItem(lists: BoardLists, from: BoardItem | null, by: 1 | -1): BoardItem | null {
  const items = all(lists);
  const at = items.findIndex(({ id }) => id === from?.id);
  if (at < 0) return items.at(by === 1 ? 0 : -1) ?? null;
  return items[(at + by + items.length) % items.length] ?? null;
}

/** The next one in its own list, as a phone steps. */
export function steppedInList(lists: BoardLists, from: BoardItem, by: 1 | -1): BoardItem {
  const list = lists[from.kind];
  const at = list.findIndex(({ id }) => id === from.id);
  return list[(at + by + list.length) % list.length] ?? from;
}

/** "DCA 1 of 5". */
export function placeOf(lists: BoardLists, { id, kind }: BoardItem): string {
  return `${ITEM_NAMES[kind]} ${lists[kind].findIndex((item) => item.id === id) + 1} of ${lists[kind].length}`;
}

/**
 * A list keeps the order it was first given: a price that moves never moves a row under the trader's finger. Only new
 * items, or items whose rank was not known (`null`) before, sort it again.
 */
export type Ranked = Readonly<{ ids: readonly string[]; unknown: readonly string[] }>;
export function keptRanks(held: Ranked | null, items: readonly Readonly<{ id: string; rank: number | null }>[]): Ranked {
  const [ids, unknown] = [new Set(held?.ids), new Set(held?.unknown)];
  const known = held && items.every(({ id, rank }) => ids.has(id) && (rank === null || !unknown.has(id)));
  if (known) return held;
  const sorted = [...items].sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
  return { ids: sorted.map(({ id }) => id), unknown: items.flatMap(({ id, rank }) => (rank === null ? id : [])) };
}

export type Unit = Readonly<{ symbol: string; decimals: number }>;
/** A coin on the board as its order needs it: `price` in the order's quote coin, `cap` in dollars. */
export type OrderUnits = Readonly<{ asset: Unit | null; quote: Unit | null; price: number | null; cap: number | null }>;

/** "40 USDC": one trade of a DCA, or all of a limit. A coin nobody could name keeps its ticker. */
function spendText(order: Order, { asset, quote }: OrderUnits, hidden: boolean, named: boolean): string {
  const unit = order.buy ? quote : asset;
  const atoms = order.dca ? order.allocation / BigInt(Math.max(1, order.dca.overview.totalTrades)) : order.remaining || order.allocation;
  const figure = hidden ? HIDDEN_AMOUNT : unit && compactFigure(String(atoms), unit.decimals);
  if (!figure || !unit) return "";
  return named && !order.buy ? figure : `${figure} ${unit.symbol}`;
}

/** What an order still holds: "320 USDC". */
export function remainingText(order: Order, { asset, quote }: OrderUnits, hidden = false): string {
  const unit = order.buy ? quote : asset;
  const figure = hidden ? HIDDEN_AMOUNT : unit && compactFigure(String(order.remaining), unit.decimals);
  return figure && unit ? `${figure} ${unit.symbol}` : "The rest";
}

/** A price in the quote coin as the market cap it stands for now. Without a cap it stays a price. */
export function priceText(value: number | null, { quote, price, cap }: OrderUnits): string | null {
  if (value === null) return null;
  if (price && cap) return capText(value / price * cap);
  return quote ? `${chartNumber(value)} ${quote.symbol}` : null;
}

/** What a limit waits for, in its quote coin for one coin. */
export function targetOf(order: Order, { asset, quote }: OrderUnits): number | null {
  return asset && quote ? orderPrices(order, asset.decimals, quote.decimals).target : null;
}

/**
 * The order in one line, after its "Buy" or "Sell": "40 USDC every day", "200 USDC at $322K". `named`: the coin's ticker
 * already stands beside it, so a sale is "3M at $67K".
 */
export function orderWords(order: Order, units: OrderUnits, hidden = false, named = false): Readonly<{ verb: "Buy" | "Sell"; rest: string }> {
  const target = priceText(targetOf(order, units), units);
  const when = order.dca ? `every ${everySpan(order.dca.overview.intervalMs)}` : target && `at ${target}`;
  return { verb: order.buy ? "Buy" : "Sell", rest: [spendText(order, units, hidden, named), when].filter(Boolean).join(" ") };
}

/** Where a sale gives up on its price and sells anyway, in its quote coin; null without a stop loss. */
export function stopOf({ limit, buy }: Order): number | null {
  const rate = limit?.outputToInputStopLossExchangeRate ?? 0;
  return !buy && rate > 0 ? rate : null;
}

/** How far the price still has to go until the order trades, at its limit or at its stop loss, in percent; 0 once it is there. Null without a price. */
export function limitAway(order: Order, units: OrderUnits): number | null {
  const target = targetOf(order, units);
  if (target === null || !units.price) return null;
  const move = (target / units.price - 1) * 100;
  const away = (order.buy ? move >= 0 : move <= 0) ? 0 : Math.abs(move);
  const stop = stopOf(order);
  return stop === null ? away : Math.min(away, Math.max(0, (1 - stop / units.price) * 100));
}

export function awayText(away: number | null): string {
  if (away === null) return "No price";
  if (away === 0) return "At its price";
  if (away < 0.1) return "<0.1% away";
  return `${away >= 100 ? Math.round(away).toLocaleString("en-US") : away.toFixed(1)}% away`;
}

/** The dearest a buying DCA pays, or the cheapest a selling one takes, in its quote coin; null when it trades at any price. */
export function dcaBound({ dca, buy, allocation }: Order, { asset, quote }: OrderUnits): number | null {
  const least = atomsOf(dca?.overview.strategy);
  if (!dca || least === null || !asset || !quote) return null;
  const spent = atomsValue(String(allocation / BigInt(Math.max(1, dca.overview.totalTrades))), (buy ? quote : asset).decimals);
  const got = atomsValue(String(least), (buy ? asset : quote).decimals);
  if (!spent || !got) return null;
  return buy ? spent / got : got / spent;
}

function atomsOf(strategy: DcaOrder["overview"]["strategy"]): bigint | null {
  try {
    const least = BigInt(strategy?.minPrice ?? 0);
    return least > 0n ? least : null;
  } catch {
    return null;
  }
}

/** The market is past the DCA's own bound, so its next trade is skipped: "below $20K" for a buy. Null while it trades. */
export function dcaWaits(order: Order, units: OrderUnits): string | null {
  const bound = dcaBound(order, units);
  if (bound === null || !units.price) return null;
  if (order.buy ? units.price <= bound : units.price >= bound) return null;
  return `${order.buy ? "below" : "above"} ${priceText(bound, units)}`;
}

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/** "34m", "5h 12m", "2d 6h", "30d": what is left, rounded down. */
export function leftText(ms: number): string {
  const [days, hours, minutes] = [Math.floor(ms / DAY), Math.floor(ms % DAY / HOUR), Math.floor(ms % HOUR / MINUTE)];
  if (days >= 7) return `${days}d`;
  if (days > 0) return hours ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${Math.max(1, minutes)}m`;
}

export const dcaDone = ({ totalTrades, tradesRemaining }: DcaOrder["overview"]) => totalTrades - tradesRemaining;

/** When a DCA trades next: "in 5h 12m", or "now" while its keeper is at it. */
export function nextText({ nextTrade }: DcaOrder["overview"], now: number): string {
  if (!nextTrade) return "soon";
  return nextTrade.timestamp > now + MINUTE ? `in ${leftText(nextTrade.timestamp - now)}` : "now";
}

/** The form offers "no end" as an expiry far ahead. */
const NO_END_MS = 365 * DAY;
const SOON_MS = DAY;

/** When a limit gives up: its words, and whether that is close enough to warn about. */
export function endOf(expiry: number, now: number): Readonly<{ text: string | null; soon: boolean }> {
  const left = expiry - now;
  if (left > NO_END_MS) return { text: null, soon: false };
  return { text: left > 0 ? leftText(left) : null, soon: left < SOON_MS };
}

/**
 * What a DCA's trades made so far, in its quote coin: what it bought is worth now, less what that cost. Dollars would need
 * the quote coin's price at every trade. `move` is the coin's own since the average trade.
 */
export function dcaResult(order: Order, { asset, quote, price }: OrderUnits): Readonly<{ move: number; made: number }> | null {
  if (!asset || !quote || !price) return null;
  const { average } = orderPrices(order, asset.decimals, quote.decimals);
  const got = atomsValue(String(order.received), (order.buy ? asset : quote).decimals);
  if (!average || got === null) return null;
  return { move: price / average - 1, made: got * (price - average) };
}

/** "12.5 SUI": an amount of a coin, without its sign. */
export function amountText(value: number, { symbol, decimals }: Unit, hidden = false): string {
  const figure = hidden ? HIDDEN_AMOUNT : compactFigure(String(BigInt(Math.round(Math.abs(value) * 10 ** decimals))), decimals);
  return `${figure ?? "0"} ${symbol}`;
}

/** A search over names and tickers. */
export const matchesCoin = (query: string, ...names: readonly (string | null | undefined)[]) => {
  const term = query.trim().toLowerCase().replace(/^\$/, "");
  return !term || names.some((name) => name?.toLowerCase().includes(term));
};

/** What each list is called in a sentence. */
export const WHAT: Readonly<Record<BoardKind, string>> = { dca: "your DCAs", limit: "your limits", coin: "your coins" };
