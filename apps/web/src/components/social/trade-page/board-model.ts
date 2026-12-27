/*
 * The Portfolio page's board: everything the wallet has as one list, and the words each row is told in. Money is in one
 * row only: what an order holds has left the wallet, so no coin's row counts it again.
 * Plain data only. `use-board.ts` reads what it needs, and the table, the side card and the phone draw it.
 */
import { atomsValue, bpsShare, HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { chartNumber } from "#web/components/charts/chart-price.ts";
import type { DcaOrder } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import { orderPrices, type Order } from "#web/components/launchpad/trade/orders/order-history.ts";
import { capText, everySpan } from "#web/components/launchpad/trade/orders/order-math.ts";
import { compactFigure } from "#web/lib/market-format.ts";

/** `coin` is a coin held, `cash` the SUI and USDC among them, `presale` what waits in presales. */
export type BoardKind = "coin" | "cash" | "presale" | "limit" | "dca";
/** What a row calls its kind. */
export const KIND_NAMES: Readonly<Record<BoardKind, string>> = { coin: "Spot", cash: "Spot", presale: "Presale", limit: "Limit", dca: "DCA" };

export const FILTERS = ["all", "coins", "limits", "dcas"] as const;
export type BoardFilter = (typeof FILTERS)[number];
export const FILTER_NAMES: Readonly<Record<BoardFilter, string>> = { all: "All", coins: "Coins", limits: "Limits", dcas: "DCAs" };
const filterOf = (kind: BoardKind): BoardFilter => kind === "limit" ? "limits" : kind === "dca" ? "dcas" : "coins";

export type BoardItem = Readonly<{
  id: string;
  kind: BoardKind;
  /** The coin it is about, in its one spelling (`coinKey`). Empty for the presales, which are about many. */
  coinType: string;
  /** Null for what stands in the wallet itself. */
  order: Order | null;
}>;
export type BoardItems = readonly BoardItem[];

export const onFilter = (items: BoardItems, filter: BoardFilter): BoardItems => filter === "all" ? items : items.filter(({ kind }) => filterOf(kind) === filter);

/** The presales have no one coin to chart. */
export const canOpen = ({ kind }: BoardItem) => kind !== "presale";

/**
 * What the page is on: the item pressed, or, once that is gone or the page moved to another coin, the first one about the
 * page's coin. Null for a coin the wallet has nothing in.
 */
export function chosenItem(items: BoardItems, picked: string | null, coinType: string | null): BoardItem | null {
  const about = items.filter((item) => canOpen(item) && item.coinType === coinType);
  return about.find(({ id }) => id === picked) ?? about[0] ?? null;
}

/** The next of the rows shown, and round again. From an item that is not among them the walk starts at the first or last. */
export function steppedItem(shown: BoardItems, from: BoardItem | null, by: 1 | -1): BoardItem | null {
  const items = shown.filter(canOpen);
  const at = items.findIndex(({ id }) => id === from?.id);
  if (at < 0) return items.at(by === 1 ? 0 : -1) ?? null;
  return items[(at + by + items.length) % items.length] ?? null;
}

/** "3 of 14", among the rows shown; null for one that is not. */
export function placeOf(shown: BoardItems, { id }: BoardItem): string | null {
  const items = shown.filter(canOpen);
  const at = items.findIndex((item) => item.id === id);
  return at < 0 ? null : `${at + 1} of ${items.length}`;
}

export type Sum = Readonly<{ /** Null when nothing in it has a price. */ usd: number | null; /** Something in it has no price. */ more: boolean }>;

/** What figures add up to. One without a price is never taken for zero. */
export const sumOf = (values: readonly (number | null)[]): Sum => ({
  usd: values.length && values.every((value) => value === null) ? null : values.reduce<number>((sum, value) => sum + (value ?? 0), 0), more: values.includes(null),
});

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
export type OrderUnits = Readonly<{ asset: Unit | null; quote: Unit | null; price: number | null; cap: number | null; /** The last read of the price failed, so it tells nothing about now. */ old?: boolean }>;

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

/** How far the price still has to go until the order trades, at its limit or at its stop loss, in percent; 0 once it is there. Null without a price of now. */
export function limitAway(order: Order, units: OrderUnits): number | null {
  const target = targetOf(order, units);
  if (target === null || !units.price || units.old) return null;
  const move = (target / units.price - 1) * 100;
  const away = (order.buy ? move >= 0 : move <= 0) ? 0 : Math.abs(move);
  const stop = stopOf(order);
  return stop === null ? away : Math.min(away, Math.max(0, (1 - stop / units.price) * 100));
}

/** The last thing a DCA tried did not go through. */
export function dcaFailed({ dca }: Order): boolean {
  const last = (times: readonly number[]) => Math.max(0, ...times);
  return !!dca?.failed.length && last(dca.failed.map(({ timestamp }) => timestamp)) > last(dca.trades.map(({ txnTimestamp }) => txnTimestamp));
}

/** What needs the trader: `warn` stands with a sign, `near` is only good to know. */
export type Alert = Readonly<{ item: BoardItem; tone: "warn" | "near"; text: string }>;
/** A limit this close to its price may fill any moment, in percent. */
const NEAR = 2;

/** The orders to look at now, the most pressing first: one that failed, one that ends, one that is stuck, one about to fill. An old price says nothing about the last two. */
export function alertsOf(items: BoardItems, unitsOf: (order: Order) => OrderUnits, now: number): readonly Alert[] {
  return items.flatMap((item): (Alert & { rank: number })[] => {
    const { order } = item;
    if (!order) return [];
    const units = unitsOf(order), verb = order.buy ? "buy" : "sell";
    if (order.dca) {
      if (dcaFailed(order)) return [{ item, tone: "warn", rank: 0, text: `last ${verb} failed` }];
      const waits = dcaWaits(order, units);
      return waits ? [{ item, tone: "warn", rank: 2, text: `DCA waits ${waits}` }] : [];
    }
    const { text, soon } = endOf(order.limit!.expiryTimestamp, now);
    if (soon) return [{ item, tone: "warn", rank: 1 + Math.max(0, order.limit!.expiryTimestamp - now) / DAY / 2, text: text ? `limit ends in ${text}` : "limit is ending" }];
    const away = limitAway(order, units);
    if (away === null || away >= NEAR) return [];
    return [{ item, tone: "near", rank: 3 + away, text: away === 0 ? `${verb} is at its price` : `${verb} is ${awayText(away)}` }];
  }).sort((a, b) => a.rank - b.rank);
}

export function awayText(away: number | null): string {
  if (away === null) return "No price";
  if (away === 0) return "At its price";
  if (away < 0.1) return "<0.1% away";
  return `${away >= 100 ? `${Math.round(away).toLocaleString("en-US")}%` : bpsShare(Math.round(away * 10) * 10)} away`;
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
  if (bound === null || !units.price || units.old) return null;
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
 * the quote coin's price at every trade. `move` is the coin's own since the average trade. Null without a price of now.
 */
export function dcaResult(order: Order, { asset, quote, price, old }: OrderUnits): Readonly<{ move: number; made: number }> | null {
  if (!asset || !quote || !price || old) return null;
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
