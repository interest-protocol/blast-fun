import type { PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";

/** One candle: its start, high, low and close, in quote atoms per coin atom, and how long it is. */
export type AlertCandle = Readonly<{ start: number; ms: number; high: number; low: number; close: number }>;
/** What one whole quote coin was worth in dollars at a time. */
export type QuotePrice = readonly [atMs: number, usd: number];

/** The highest and lowest price from a time on, and what a quote coin was worth then; null when unknown. */
type PriceMark = Readonly<{ at: number; high: number; low: number; usd: number | null }>;

/** What turns a mark into an alert's unit. */
export type CoinScale = Readonly<{
  /** Turns a price in atoms into one of whole coins. */
  scale: number;
  /** Whole coins in circulation; null when unknown. */
  circulating: number | null;
}>;

export type WaitingLevel = Pick<PriceAlertPut, "unit" | "direction"> & Readonly<{ level: number; checkedMs: number }>;

/**
 * A coin's recorded prices as marks, oldest first. A candle's high and low hold every trade in it, so a spike of one
 * trade counts. The dollar price also moves while nobody trades, as the price tag beside the chart does, so each price of
 * the quote coin is a mark too, at the coin's last close. Both lists come oldest first, `quoteUsd` empty when unknown.
 */
export function priceMarks(candles: readonly AlertCandle[], quoteUsd: readonly QuotePrice[]): readonly PriceMark[] {
  let quote = 0;
  const traded = candles.map(({ start, ms, high, low }) => {
    while (quote + 1 < quoteUsd.length && quoteUsd[quote + 1]![0] <= start + ms) quote += 1;
    return { at: start, high, low, usd: quoteUsd[quote]?.[1] ?? null };
  });
  let last = -1;
  // The newest candle may still be open, so its close counts from its start.
  const closedBy = (index: number) => candles[index]!.start + (index === candles.length - 1 ? 0 : candles[index]!.ms);
  const repriced = quoteUsd.flatMap(([at, usd]) => {
    while (last + 1 < candles.length && closedBy(last + 1) <= at) last += 1;
    return last < 0 ? [] : [{ at, high: candles[last]!.close, low: candles[last]!.close, usd }];
  });
  return [...traded, ...repriced].sort((left, right) => left.at - right.at);
}

/** Whether `alert` can be checked at all: a dollar level needs dollars, a market cap the coins in circulation too. */
export function checkable({ unit }: Pick<WaitingLevel, "unit">, marks: readonly PriceMark[], { circulating }: CoinScale): boolean {
  if (unit === "price_quote") return true;
  return marks.every(({ usd }) => usd !== null) && (unit === "price_usd" || circulating !== null);
}

/** A price times its rates can differ from the level it is at in its last digits. */
const SAME = 1e-9;

/** When the price first reached the level since the alert was last checked, or null. */
export function reachedAt(alert: WaitingLevel, marks: readonly PriceMark[], { scale, circulating }: CoinScale): number | null {
  const coins = alert.unit === "market_cap_usd" ? circulating ?? 0 : 1;
  const reached = marks.find(({ at, high, low, usd }) => {
    if (at < alert.checkedMs) return false;
    const rate = (alert.unit === "price_quote" ? 1 : usd ?? 0) * scale * coins;
    return alert.direction === "above" ? high * rate >= alert.level * (1 - SAME) : low * rate <= alert.level * (1 + SAME);
  });
  return reached?.at ?? null;
}
