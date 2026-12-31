import type { AppMarketFunding, AppOrderBook } from "@blast/core/modules/social/contracts/app-perps-orders.ts";
import { exactNumber, exactText, fixedExact, type Exact } from "@blast/core/lib/exact-amount.ts";

import type { ApiCandle, Book, FundingRate } from "./api.ts";

/** Aftermath's order book and funding as the app shows them. Its numbers become text here, and nothing is counted with them afterwards. */

export const exact = (value: number): Exact => {
  const found = exactNumber(value);
  if (!found) throw new RangeError("Not an amount.");
  return found;
};
export const plain = (value: number) => exactText(exact(value));
export const dollars = (value: Exact) => fixedExact(value, 2);
export function signed(value: number, places = 2): string {
  const text = fixedExact(exact(Math.abs(value)), places);
  return value < 0 && /[1-9]/.test(text) ? `-${text}` : text;
}

export const marketKey = (marketId: string) => `aftermath:${marketId}`;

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

/** Both sides whole. Everyone who looks shares it, and `levels` cuts it for one of them. */
export type WholeBook = Omit<AppOrderBook, "at_ms">;
export const cutBook = (book: WholeBook, atMs: number, levels: number): AppOrderBook => ({ ...book, at_ms: atMs, bids: book.bids.slice(0, levels), asks: book.asks.slice(0, levels) });

export function bookView(marketId: string, book: Book, levels: number): WholeBook {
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
    market_id: marketKey(marketId),
    mid_price_usd: middle === null ? null : plain(Number(middle.toPrecision(12))),
    // The two sides can cross for a moment, while an order waits for its price to be checked.
    spread_bps: middle === null ? null : (Math.max(0, ask! - bid!) / middle * 10_000).toFixed(1),
    bids: side(book.bids), asks: side(book.asks), next_read_ms: BOOK_READ_MS,
  };
}
