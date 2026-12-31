import { compareExact, exactDecimal, multiplyExact, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import type { PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";

/**
 * An alert to hold against trades: for `coin_count` coins to be worth `level`. That is 1 for a price, and for a market cap the
 * coins there were when it was set. Trades from before `armedMs` do not count for it.
 */
export type JudgedAlert = Pick<PriceAlertPut, "unit" | "direction" | "level"> & Readonly<{ alertId: string; coin_count: string; armedMs: number }>;

/** A trade as recorded: its price in quote atoms per coin atom, and what one whole quote coin was worth in dollars when it was made. */
export type AlertTrade = Readonly<{ timestampMs: number; price: string | null; quoteUsd?: string | null }>;

/** Whether two numbers are too close for a comparison of their floats to be sure. */
const isClose = (left: number, right: number) => Math.abs(left - right) <= 1e-9 * Math.max(left, right);

/**
 * Holds alerts on one coin against its trades, which come page by page, the pages in any order and each newest first.
 *
 * THE rule for every kind of level: a trade reaches it, at the price it was made at, in dollars at that trade's own dollar
 * rate. Nothing else does, so what an alert finds is settled by the coin's trades alone, whoever looks and whenever. A trade
 * that the engine gave no dollar rate, or one of zero, reaches no level in dollars. A market cap is one fixed price from the
 * moment it was set: burns and unlocks since then do not move it.
 *
 * What it costs: the levels are sorted once. For each trade a search in them tells how many it reaches, and only that compares
 * exact numbers, a dozen times or so. The rest compares whole numbers: which of a page's trades is the first for an alert.
 */
export function createJudge(alerts: readonly JudgedAlert[], { decimals, quoteDecimals }: Readonly<{ decimals: number; quoteDecimals: number }>) {
  const groups = [...Map.groupBy(alerts, ({ unit, direction }) => `${unit === "price_quote"} ${direction}`).values()].map((group) => {
    const { unit, direction } = group[0]!;
    const way = direction === "above" ? 1 : -1;
    // The levels that a price reaches first come first, so it reaches all up to one of them.
    const levels = group.map((alert) => ({ alert, level: exactDecimal(alert.level)!, coins: exactDecimal(alert.coin_count)!, about: Number(alert.level) / Number(alert.coin_count) }))
      .toSorted((left, right) => way * (isClose(left.about, right.about) ? compareExact(multiplyExact(left.level, right.coins), multiplyExact(right.level, left.coins)) : left.about - right.about));
    return { inQuote: unit === "price_quote", way, levels };
  });
  const reached = new Map<string, number>();

  function pricesOf({ price: atoms, quoteUsd }: AlertTrade): Readonly<{ quote: Exact | null; usd: Exact | null }> {
    const recorded = exactDecimal(atoms);
    if (!recorded?.n) return { quote: null, usd: null };
    const quote = shiftExact(recorded, quoteDecimals - decimals);
    const rate = exactDecimal(quoteUsd);
    return { quote, usd: rate?.n ? multiplyExact(quote, rate) : null };
  }

  /** How many of a group's levels a price reaches: that many from the first. */
  function reachOf({ way, levels }: (typeof groups)[number], price: Exact | null): number {
    if (!price) return 0;
    let [low, high] = [0, levels.length];
    while (low < high) {
      const middle = (low + high) >>> 1;
      const { level, coins } = levels[middle]!;
      if (way * compareExact(multiplyExact(price, coins), level) >= 0) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /** Holds one group against the trades of a page, the oldest first: the first that reaches a level settles it for this page. */
  function hold(group: (typeof groups)[number], trades: readonly (Readonly<{ at: number }> & ReturnType<typeof pricesOf>)[]): void {
    const reaches = trades.map(({ at, quote, usd }) => ({ at, count: reachOf(group, group.inQuote ? quote : usd) })).filter(({ count }) => count);
    const most = reaches.reduce((highest, { count }) => Math.max(highest, count), 0);
    for (const [index, { alert }] of group.levels.slice(0, most).entries()) {
      const first = reaches.find(({ at, count }) => at >= alert.armedMs && index < count);
      if (first) reached.set(alert.alertId, Math.min(first.at, reached.get(alert.alertId) ?? Infinity));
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
