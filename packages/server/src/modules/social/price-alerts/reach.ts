import type { PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";

/** One candle: its start, high, low and close, in quote atoms per coin atom, and how long it is. */
export type AlertCandle = Readonly<{ start: number; ms: number; high: number; low: number; close: number }>;
/** What one whole quote coin was worth in dollars at a time. */
export type QuotePrice = readonly [atMs: number, usd: number];

/**
 * The highest and lowest price at a time, and the least and most a quote coin was worth meanwhile; null when unknown. They
 * are two figures only where the quote's price changed inside a candle, which does not say which of its trades came first.
 */
type PriceMark = Readonly<{ at: number; high: number; low: number; usd: Readonly<{ least: number; most: number }> | null }>;

/** What turns a mark into an alert's unit. */
export type CoinScale = Readonly<{
  /** Turns a price in atoms into one of whole coins. */
  scale: number;
  /** Whole coins in circulation; null when unknown. */
  circulating: number | null;
}>;

export type WaitingLevel = Pick<PriceAlertPut, "unit" | "direction"> & Readonly<{ level: number; checkedMs: number }>;

/** The place of the newest quote price at or before a time, or -1. */
function quoteAt(quoteUsd: readonly QuotePrice[], time: number): number {
  let [from, to] = [0, quoteUsd.length];
  while (from < to) {
    const middle = (from + to) >> 1;
    if (quoteUsd[middle]![0] <= time) from = middle + 1;
    else to = middle;
  }
  return from - 1;
}

/**
 * A coin's recorded prices up to `through` as marks. A candle's high and low hold every trade in it, so a spike of one trade
 * counts. From a candle's end to the next trade the price is its close, which is worth more or less in dollars whenever the
 * quote coin moves, as the price tag beside the chart is. A price is only ever put with what the quote was worth at that
 * time, never with a later figure: an alert must not name a value the coin never had. Both lists come oldest first.
 */
export function priceMarks(candles: readonly AlertCandle[], quoteUsd: readonly QuotePrice[], through: number): readonly PriceMark[] {
  const last = quoteAt(quoteUsd, through);
  /** What the quote was worth from its price at `first` to the one at `to`. */
  const worth = (first: number, to: number): PriceMark["usd"] => {
    if (first < 0) return null;
    const usd = quoteUsd.slice(first, to + 1).map((price) => price[1]);
    return { least: Math.min(...usd), most: Math.max(...usd) };
  };
  return candles.flatMap(({ start, ms, high, low, close }, index) => {
    const end = Math.min(start + ms, through);
    const atEnd = quoteAt(quoteUsd, end);
    const marks: PriceMark[] = [{ at: start, high, low, usd: worth(quoteAt(quoteUsd, start), atEnd) }, { at: end, high: close, low: close, usd: worth(atEnd, atEnd) }];
    const next = candles[index + 1]?.start ?? Infinity;
    for (let quote = atEnd + 1; quote <= last && quoteUsd[quote]![0] < next; quote += 1) {
      marks.push({ at: quoteUsd[quote]![0], high: close, low: close, usd: worth(quote, quote) });
    }
    return marks;
  });
}

/** Whether an alert can be checked at all: a dollar level needs dollars, a market cap the coins in circulation too. */
export function checkable({ unit, checkedMs }: Pick<WaitingLevel, "unit" | "checkedMs">, marks: readonly PriceMark[], { circulating }: CoinScale): boolean {
  if (unit === "price_quote") return true;
  return marks.every(({ at, usd }) => at < checkedMs || usd !== null) && (unit === "price_usd" || circulating !== null);
}

/** What a few multiplications of doubles can be off by, so a price at the very level reaches it. */
const ROUNDING = 1e-14;

/** When the price first reached the level since the alert was last checked, or null. */
export function reachedAt(alert: WaitingLevel, marks: readonly PriceMark[], { scale, circulating }: CoinScale): number | null {
  const above = alert.direction === "above";
  const coins = alert.unit === "market_cap_usd" ? circulating ?? 0 : 1;
  const reached = marks.find(({ at, high, low, usd }) => {
    if (at < alert.checkedMs) return false;
    // Where a candle leaves the quote's price open, the one further from the level counts.
    const quote = alert.unit === "price_quote" ? 1 : usd?.[above ? "least" : "most"];
    if (quote === undefined) return false;
    const value = (above ? high : low) * quote * scale * coins;
    return above ? value >= alert.level * (1 - ROUNDING) : value <= alert.level * (1 + ROUNDING);
  });
  return reached?.at ?? null;
}
