import { compareExact, exactAtoms, exactDecimal, multiplyExact, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import type { PriceAlertPut, PriceAlertUnit } from "@blast/core/modules/social/contracts/price-alerts.ts";

/** An alert that still waits. Only prices from `checkedMs` on are its own. */
export type WaitingAlert = Pick<PriceAlertPut, "unit" | "direction" | "level"> & Readonly<{ alertId: string; checkedMs: number }>;

/** A coin's trade as recorded: its price in quote atoms per coin atom, its size, and what that was worth in dollars then. */
export type AlertTrade = Readonly<{ timestampMs: number; price: string | null; quoteAmount: bigint; volumeUsd: string | null }>;

/** What one whole quote coin was worth in dollars at a time. */
export type QuoteRate = Readonly<{ at: number; usd: string }>;

/** What turns a recorded price into an alert's unit. */
export type CoinScale = Readonly<{
  decimals: number;
  quoteDecimals: number;
  /** Atoms in circulation today, for past prices too: the chart draws its whole market cap line with them. Null when unknown. */
  circulating: string | null;
}>;

/** An exact figure, as a numerator over a denominator, so nothing is ever rounded. */
type Figure = Readonly<{ over: Exact; under: Exact }>;

const ONE: Exact = { n: 1n, scale: 0 };
/** A trade worth less says too little about the dollar rate: the engine cuts its value off at a whole atom. */
const LEAST_USD: Exact = { n: 1n, scale: 2 };

/** What one whole quote coin was worth when it was traded, from the trade's own dollar value; null when the engine has none. */
function rateOf({ quoteAmount, volumeUsd }: AlertTrade, quoteDecimals: number): Figure | null {
  const usd = exactDecimal(volumeUsd);
  const quote = exactAtoms(quoteAmount, quoteDecimals);
  return usd && quote && quote.n > 0n && compareExact(usd, LEAST_USD) >= 0 ? { over: usd, under: quote } : null;
}

/**
 * Finds when each alert's level was first reached, from a coin's trades handed over newest first.
 *
 * Every price it judges is one the coin had: a trade at its own dollar value, and the last trade before a dollar rate at
 * that rate, because a coin that rests is worth more or less whenever its quote moves. Where a dollar figure is not
 * known nothing is judged, and the next one that is known counts.
 */
export function createReach(alerts: readonly WaitingAlert[], rates: readonly QuoteRate[], { decimals, quoteDecimals, circulating }: CoinScale, through: number) {
  const levels = [...Map.groupBy(alerts, ({ unit, direction }) => `${unit} ${direction}`).values()].map((group) => {
    const { unit, direction } = group[0]!;
    // The levels a price reaches first come first, so the first one it misses ends the search.
    const way = direction === "above" ? 1 : -1;
    return { unit, way, waiting: group.map((alert) => ({ ...alert, exact: exactDecimal(alert.level)! })).sort((left, right) => way * compareExact(left.exact, right.exact)) };
  });
  const coins = exactAtoms(circulating, decimals);
  const newestRates = rates.filter(({ at }) => at <= through).toSorted((left, right) => right.at - left.at);
  const reached = new Map<string, number>();
  let rateIndex = 0;

  function judge(at: number, price: Exact, rate: Figure | null): void {
    const usd = rate && { over: multiplyExact(price, rate.over), under: rate.under };
    const figures: Record<PriceAlertUnit, Figure | null> = {
      price_quote: { over: price, under: ONE },
      price_usd: usd,
      market_cap_usd: usd && coins?.n ? { over: multiplyExact(usd.over, coins), under: usd.under } : null,
    };
    for (const { unit, way, waiting } of levels) {
      const figure = figures[unit];
      if (!figure) continue;
      for (const { alertId, exact, checkedMs } of waiting) {
        if (way * compareExact(figure.over, multiplyExact(exact, figure.under)) < 0) break;
        // Older ones come later, so the last one kept is the first crossing.
        if (at >= checkedMs) reached.set(alertId, at);
      }
    }
  }

  return {
    trade(trade: AlertTrade): void {
      const atoms = exactDecimal(trade.price);
      if (!atoms?.n) return;
      const price = shiftExact(atoms, quoteDecimals - decimals);
      for (; rateIndex < newestRates.length && newestRates[rateIndex]!.at >= trade.timestampMs; rateIndex += 1) {
        const { at, usd } = newestRates[rateIndex]!;
        const over = exactDecimal(usd);
        judge(at, price, over && { over, under: ONE });
      }
      // Newer trades than the first page covers are the next check's.
      if (trade.timestampMs <= through) judge(trade.timestampMs, price, rateOf(trade, quoteDecimals));
    },
    reached: reached as ReadonlyMap<string, number>,
  };
}
