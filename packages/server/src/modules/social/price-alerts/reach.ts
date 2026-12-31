import { compareExact, exactDecimal, multiplyExact, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import type { PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";

/**
 * An alert to hold against trades: for `coin_count` coins to be worth `level`. That is 1 for a price, and for a market cap the
 * coins there were when it was set. Trades from before `armedMs` do not count for it.
 */
export type JudgedAlert = Pick<PriceAlertPut, "unit" | "direction" | "level"> & Readonly<{ alertId: string; coin_count: string; armedMs: number }>;

/** A trade as recorded: its price in quote atoms per coin atom, and what one whole quote coin was worth in dollars when it was made. */
export type AlertTrade = Readonly<{ timestampMs: number; price: string | null; quoteUsd?: string | null }>;

/**
 * Holds alerts on one coin against its trades, which come page by page, the pages in any order and each newest first.
 *
 * THE rule for every kind of level: a trade reaches it, at the price it was made at, in dollars at that trade's own dollar
 * rate. Nothing else does, so what an alert finds is settled by the coin's trades alone, whoever looks and whenever. A trade
 * that the engine gave no dollar rate, or one of zero, reaches no level in dollars. A market cap is one fixed price from the
 * moment it was set: burns and unlocks since then do not move it.
 *
 * What it costs: in each page an alert is compared once with a trade that misses its level and at most once with one that
 * reaches it, and with those from before its time, which one page of all has. `price-alerts.ts` in the contracts has the
 * limits that keep this small.
 */
export function createJudge(alerts: readonly JudgedAlert[], { decimals, quoteDecimals }: Readonly<{ decimals: number; quoteDecimals: number }>) {
  const groups = [...Map.groupBy(alerts, ({ unit, direction }) => `${unit === "price_quote"} ${direction}`).values()].map((group) => {
    const { unit, direction } = group[0]!;
    // The levels a price reaches first come first, so the first one it misses ends the search.
    const way = direction === "above" ? 1 : -1;
    const waiting = group.map((alert) => ({ alert, level: exactDecimal(alert.level)!, coins: exactDecimal(alert.coin_count)! }));
    return { inQuote: unit === "price_quote", way, waiting: waiting.toSorted((left, right) => way * compareExact(multiplyExact(left.level, right.coins), multiplyExact(right.level, left.coins))) };
  });
  const reached = new Map<string, number>();

  function pricesOf({ price: atoms, quoteUsd }: AlertTrade): Readonly<{ quote: Exact | null; usd: Exact | null }> {
    const recorded = exactDecimal(atoms);
    if (!recorded?.n) return { quote: null, usd: null };
    const quote = shiftExact(recorded, quoteDecimals - decimals);
    const rate = exactDecimal(quoteUsd);
    return { quote, usd: rate?.n ? multiplyExact(quote, rate) : null };
  }

  /** Holds one group against the trades of a page, the oldest first: the first that reaches a level settles it for this page. */
  function hold({ inQuote, way, waiting }: (typeof groups)[number], trades: readonly (Readonly<{ at: number }> & ReturnType<typeof pricesOf>)[]): void {
    let open = waiting.filter(({ alert }) => alert.armedMs <= trades.at(-1)!.at);
    for (const { at, quote, usd } of trades) {
      const price = inQuote ? quote : usd;
      const missed = price ? open.findIndex(({ level, coins }) => way * compareExact(multiplyExact(price, coins), level) < 0) : 0;
      const past = missed < 0 ? open : open.slice(0, missed);
      const early = past.filter(({ alert }) => at < alert.armedMs);
      if (early.length === past.length) continue;
      for (const { alert } of past) if (at >= alert.armedMs) reached.set(alert.alertId, Math.min(at, reached.get(alert.alertId) ?? Infinity));
      open = early.concat(open.slice(past.length));
    }
  }

  return {
    /** When each alert's level was first reached, as far as the trades so far tell. */
    reached: reached as ReadonlyMap<string, number>,
    /** Some more trades. */
    trades(page: readonly AlertTrade[]): void {
      if (!page.length || !groups.length) return;
      const trades = page.toReversed().map((trade) => ({ at: trade.timestampMs, ...pricesOf(trade) }));
      groups.forEach((group) => { hold(group, trades); });
    },
  };
}
