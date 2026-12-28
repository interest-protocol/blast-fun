import type { AppMarketFunding, AppFunding, AppOrderBook, AppOrderEvents, AppWaitingOrders } from "@blast/core/modules/social/contracts/app-perps-orders.ts";
import { exactNumber, exactText, fixedExact, multiplyExact, type Exact } from "@blast/core/lib/exact-amount.ts";

import { decimalText } from "../../amounts.ts";
import type { ApiCandle, Book, FundingPayment, FundingRate, MarketEntry, OrderEvent, Page } from "./api.ts";

/** Aftermath's answers as the app's lists. Its numbers become text here, and nothing is counted with them afterwards. */

/** A market's short name, from the app's own market list. */
export type SymbolOf = (marketId: string) => string;

const exact = (value: number): Exact => {
  const found = exactNumber(value);
  if (!found) throw new RangeError("Not an amount.");
  return found;
};
export const plain = (value: number) => exactText(exact(value));
const dollars = (value: Exact) => fixedExact(value, 2);
export function signed(value: number, places = 2): string {
  const text = fixedExact(exact(Math.abs(value)), places);
  return value < 0 && /[1-9]/.test(text) ? `-${text}` : text;
}

export const marketKey = (marketId: string) => `aftermath:${marketId}`;
const marketOf = (marketId: string, symbolOf: SymbolOf) => ({ market_id: marketKey(marketId), symbol: symbolOf(marketId) });
export const waitingOrderId = (marketId: string, number: bigint | string) => `${marketKey(marketId)}:${number}`;

const HISTORY_READ_MS = 15_000;
const nextCursor = ({ next }: Page<unknown>) => (next === null ? null : String(next));

/** Rows of one transaction have no number of their own, so their place among them is part of the id. A page holds all of them. */
function numbered<Row extends Readonly<{ txDigest: string }>>(rows: readonly Row[]): (Row & { id: string })[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const place = seen.get(row.txDigest) ?? 0;
    seen.set(row.txDigest, place + 1);
    return { ...row, id: `${row.txDigest}:${place}` };
  });
}

export function orderEventsView(page: Page<OrderEvent>, symbolOf: SymbolOf): AppOrderEvents {
  return {
    // The venue also lists a match that filled nothing.
    events: numbered(page.rows).filter(({ size }) => size > 0).map((row) => {
      const filled = row.eventType === "filled";
      return {
        event_id: row.id, event: row.eventType, at_ms: row.timestamp, transaction_id: row.txDigest, ...marketOf(row.marketId, symbolOf),
        waiting_order_id: row.orderId === null ? null : waitingOrderId(row.marketId, row.orderId),
        side: row.side, price_usd: plain(row.price), size: plain(row.size), size_usd: dollars(multiplyExact(exact(row.price), exact(row.size))),
        fee_usd: filled && row.fees !== null ? signed(row.fees) : null,
        profit_usd: filled && row.pnl !== null ? signed(row.pnl) : null,
      };
    }),
    next_cursor: nextCursor(page), next_read_ms: HISTORY_READ_MS,
  };
}

export function fundingView(page: Page<FundingPayment>, symbolOf: SymbolOf): AppFunding {
  return {
    payments: numbered(page.rows).map((row) => ({
      payment_id: row.id, at_ms: row.timestamp, transaction_id: row.txDigest, ...marketOf(row.marketId, symbolOf), usd: signed(row.collateralChangeUsd),
    })),
    next_cursor: nextCursor(page), next_read_ms: HISTORY_READ_MS,
  };
}

const HOUR_MS = 3_600_000;
/** The venue pays in dollars for each coin. `hours` are the candles that say what a coin cost then. */
export function marketFundingView(rates: readonly FundingRate[], hours: readonly ApiCandle[]): AppMarketFunding {
  let next = 0;
  let price: number | null = null;
  return {
    rates: rates.flatMap(({ timestamp, longFundingRate }) => {
      // A payment closes the hour before it. A quiet hour keeps the last price.
      for (; next < hours.length && hours[next]!.timestamp + HOUR_MS <= timestamp; next += 1) price = hours[next]!.close;
      return price === null ? [] : [{ at_ms: timestamp, bps_hour: signed((longFundingRate / price) * 10_000, 4) }];
    }),
  };
}

const BOOK_READ_MS = 1_000;

export function bookView(marketId: string, book: Book, atMs: number, levels: number): AppOrderBook {
  const side = (rows: Book["bids"]) => {
    let sum = 0;
    return rows.slice(0, levels).map(({ price, size }) => {
      sum += price * size;
      return { price_usd: plain(price), size: plain(size), sum_usd: dollars(exact(sum)) };
    });
  };
  const [bid, ask] = [book.bids[0]?.price, book.asks[0]?.price];
  const middle = bid !== undefined && ask !== undefined ? (bid + ask) / 2 : null;
  return {
    market_id: marketKey(marketId), at_ms: atMs,
    mid_price_usd: middle === null ? null : plain(Number(middle.toPrecision(12))),
    // The two sides can cross for a moment, while an order waits for its price to be checked.
    spread_bps: middle === null ? null : (Math.max(0, ask! - bid!) / middle * 10_000).toFixed(1),
    bids: side(book.bids), asks: side(book.asks), next_read_ms: BOOK_READ_MS,
  };
}

/** What only the chain says about a waiting order. */
export type OrderOnChain = Readonly<{ account: bigint; /** Billionths that didn't fill yet. */ left: bigint; reduceOnly: boolean; expiresAtMs: number | null; clientId: string | null }>;
/** The app's own order for a number that it put on a waiting order. */
export type OwnOrderOf = (clientId: string) => string | null;

const SIDE = 1n << 127n;
const PRICE_MOST = (1n << 64n) - 1n;
/** An order's number holds its side and price. Best price first on both sides, so a buy's price counts down. */
export function readOrderNumber(number: bigint): Readonly<{ side: "buy" | "sell"; price: bigint }> {
  const high = number >> 64n;
  return number >= SIDE ? { side: "buy", price: PRICE_MOST - high } : { side: "sell", price: high };
}

/** Sizes and prices on chain count billionths. */
const G = 9;
const WAITING_READ_MS = 2_000;

/**
 * Margin that is there for waiting orders and not for the position: what they add to the market's need. The contract
 * asks margin for the larger side, at the market's price. Without a position it is all of it, also when no order is left:
 * the money of an order that ended stays there until the person takes it back.
 */
export function heldForOrders(entry: MarketEntry, markPrice: number): number {
  const { baseAssetAmount: base, bidsQuantity: bids, asksQuantity: asks, collateralUsd: margin, leverage } = entry;
  if (base === 0) return Math.max(0, margin);
  if (leverage === null) return 0;
  const more = Math.max(Math.abs(base + bids), Math.abs(base - asks)) - Math.abs(base);
  return Math.min(Math.max(0, margin), (Math.max(0, more) * markPrice) / leverage);
}

export function waitingOrdersView(ask: Readonly<{
  entries: readonly MarketEntry[]; markPrices: ReadonlyMap<string, number>;
  /** By market and number. An order that is not there was filled or cancelled since. */
  onChain: ReadonlyMap<string, OrderOnChain>;
  ownOrderOf: OwnOrderOf; symbolOf: SymbolOf; nowMs: number;
}>): AppWaitingOrders {
  const waiting = ask.entries.filter(({ pendingOrders }) => pendingOrders.length > 0);
  return {
    orders: waiting.flatMap((entry) => entry.pendingOrders.flatMap(({ orderId: number, currentSize, initialSize }) => {
      const id = waitingOrderId(entry.marketId, number);
      const more = ask.onChain.get(id);
      if (!more) return [];
      const { side, price } = readOrderNumber(number);
      const filled = initialSize - currentSize;
      return [{
        waiting_order_id: id, order_id: more.clientId === null ? null : ask.ownOrderOf(more.clientId), ...marketOf(entry.marketId, ask.symbolOf),
        direction: (side === "buy") !== more.reduceOnly ? "long" as const : "short" as const,
        action: more.reduceOnly ? "limit_close" as const : "limit_open" as const,
        status: more.expiresAtMs !== null && more.expiresAtMs <= ask.nowMs ? "expired" as const : filled > 0n ? "partly_filled" as const : "waiting" as const,
        limit_price_usd: decimalText(price, G), size: decimalText(initialSize, G), filled_size: decimalText(filled, G), left_size: decimalText(currentSize, G),
        filled_bps: Number((filled * 10_000n) / initialSize), expires_at_ms: more.expiresAtMs,
      }];
    })),
    held: ask.entries.flatMap((entry) => {
      const usd = fixedExact(exact(heldForOrders(entry, ask.markPrices.get(entry.marketId) ?? 0)), 2, "floor");
      return usd === "0.00" ? [] : [{ market_id: marketKey(entry.marketId), usd }];
    }),
    next_read_ms: WAITING_READ_MS,
  };
}
