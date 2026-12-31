import { compareExact, exactDecimal, multiplyExact, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import type { PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";

/**
 * An alert that still waits: for `coin_count` coins to be worth `level`. That is 1 for a price, and for a market cap the coins
 * there were when it was set. Every trade before `checkedMs` was judged for it, or came before it was set.
 */
export type WaitingAlert = Pick<PriceAlertPut, "unit" | "direction" | "level"> & Readonly<{ alertId: string; coin_count: string; checkedMs: number }>;

/** A trade as recorded: its price in quote atoms per coin atom, and what one whole quote coin was worth in dollars when it was made. */
export type AlertTrade = Readonly<{ timestampMs: number; price: string | null; quoteUsd?: string | null }>;

/** How far an alert is checked, when its level was first reached, if it was, and whether trades it needed may be missing. */
export type Judged<Alert> = Readonly<{ alert: Alert; checkedMs: number; reachedMs: number | null; tradesLost: boolean }>;

/**
 * Holds alerts on one coin against its trades, which come page by page, newest first.
 *
 * THE rule for every kind of level: a trade reaches it, at the price it was made at, in dollars at that trade's own dollar
 * rate. Nothing else does, so what an alert finds is settled by the coin's trades alone, whoever looks and whenever. A trade
 * that the engine gave no dollar rate, or one of zero, reaches no level in dollars. A market cap is one fixed price from the
 * moment it was set: burns and unlocks since then do not move it. An alert that may miss trades goes on without them and
 * says so, because waiting for them would end it for good.
 *
 * What it costs: in each page an alert is compared once with a trade that misses its level and at most once with one that
 * reaches it, and with those from before it was checked, which one page of all has. `price-alerts.ts` in the contracts has
 * the limits that keep this small.
 */
export function createJudge<Alert extends WaitingAlert>(alerts: readonly Alert[], { decimals, quoteDecimals }: Readonly<{ decimals: number; quoteDecimals: number }>) {
  const groups = [...Map.groupBy(alerts, ({ unit, direction }) => `${unit === "price_quote"} ${direction}`).values()].map((group) => {
    const { unit, direction } = group[0]!;
    // The levels a price reaches first come first, so the first one it misses ends the search.
    const way = direction === "above" ? 1 : -1;
    const waiting = group.map((alert) => ({ alert, level: exactDecimal(alert.level)!, coins: exactDecimal(alert.coin_count)! }));
    return { inQuote: unit === "price_quote", way, waiting: waiting.toSorted((left, right) => way * compareExact(multiplyExact(left.level, right.coins), multiplyExact(right.level, left.coins))) };
  });
  const reached = new Map<string, number>();
  /** The times within which a trade may be missing. */
  const gaps: (readonly [fromMs: number, throughMs: number])[] = [];

  function pricesOf({ price: atoms, quoteUsd }: AlertTrade): Readonly<{ quote: Exact | null; usd: Exact | null }> {
    const recorded = exactDecimal(atoms);
    if (!recorded?.n) return { quote: null, usd: null };
    const quote = shiftExact(recorded, quoteDecimals - decimals);
    const rate = exactDecimal(quoteUsd);
    return { quote, usd: rate?.n ? multiplyExact(quote, rate) : null };
  }

  /** Holds one group against the trades of a page, the oldest first: the first that reaches a level settles it for this page. */
  function hold({ inQuote, way, waiting }: (typeof groups)[number], trades: readonly (Readonly<{ at: number }> & ReturnType<typeof pricesOf>)[]): void {
    let open = waiting.filter(({ alert }) => alert.checkedMs <= trades.at(-1)!.at);
    for (const { at, quote, usd } of trades) {
      const price = inQuote ? quote : usd;
      const missed = price ? open.findIndex(({ level, coins }) => way * compareExact(multiplyExact(price, coins), level) < 0) : 0;
      const past = missed < 0 ? open : open.slice(0, missed);
      const early = past.filter(({ alert }) => at < alert.checkedMs);
      if (early.length === past.length) continue;
      // An older page may have one from before this.
      for (const { alert } of past) if (at >= alert.checkedMs) reached.set(alert.alertId, at);
      open = early.concat(open.slice(past.length));
    }
  }

  return {
    /** The next older page. */
    trades(page: readonly AlertTrade[]): void {
      if (!page.length || !groups.length) return;
      const trades = page.toReversed().map((trade) => ({ at: trade.timestampMs, ...pricesOf(trade) }));
      groups.forEach((group) => { hold(group, trades); });
    },
    /** A trade may be missing, no earlier and no later than this. */
    missing(fromMs: number, throughMs: number): void { gaps.push([fromMs, throughMs]); },
    /**
     * What is settled once every trade from a time up to another was given: the alerts whose every trade up to there that is.
     * The others need more.
     */
    settled(from: number, through: number): readonly Judged<Alert>[] {
      return alerts.filter(({ checkedMs }) => checkedMs >= from && checkedMs < through)
        .map((alert) => {
          const reachedMs = reached.get(alert.alertId) ?? null;
          // One from after the crossing changes nothing.
          const tradesLost = gaps.some(([fromMs, throughMs]) => throughMs >= alert.checkedMs && (reachedMs === null || fromMs < reachedMs));
          return { alert, checkedMs: through, reachedMs, tradesLost };
        });
    },
  };
}
