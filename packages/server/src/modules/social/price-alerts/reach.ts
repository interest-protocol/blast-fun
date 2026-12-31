import { compareExact, exactDecimal, multiplyExact, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import type { PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";

/**
 * An alert that still waits: for `coin_count` coins to be worth `level`. That is 1 for a price, and for a market cap the coins
 * there were when it was set. Every trade before `checkedMs` was judged for it, or came before it was set.
 */
export type WaitingAlert = Pick<PriceAlertPut, "unit" | "direction" | "level"> & Readonly<{ alertId: string; coin_count: string; checkedMs: number }>;

/** A trade as recorded: its price in quote atoms per coin atom, and what one whole quote coin was worth in dollars when it was made. */
export type AlertTrade = Readonly<{ timestampMs: number; price: string | null; quoteUsd?: string | null }>;

/** A coin's trades over some time, the newest first. */
export type Stretch = Readonly<{
  trades: readonly AlertTrade[];
  /** Every trade from here up to `through` is in it, except those that nobody has anymore. */
  from: number;
  /** Every trade before here is in it or older. More may come of this very millisecond. */
  through: number;
  /** Trades from before this were archived and cannot be read anymore. 0 when none that matters was. */
  lostBefore: number;
}>;

/** How far an alert is checked, when its level was first reached, if it was, and whether trades it needed are gone. */
export type Judged<Alert> = Readonly<{ alert: Alert; checkedMs: number; reachedMs: number | null; tradesLost: boolean }>;

/**
 * Holds alerts on one coin against a stretch of its trades. Answers those that it takes further: the ones whose every trade
 * up to its end is in it. The others need another stretch.
 *
 * THE rule for every kind of level: a trade reaches it, at the price it was made at, in dollars at that trade's own dollar
 * rate. Nothing else does, so what an alert finds is settled by the coin's trades alone, whoever looks and whenever. A trade
 * that the engine gave no dollar rate, or one of zero, reaches no level in dollars. A market cap is one fixed price from the
 * moment it was set: burns and unlocks since then do not move it. An alert whose trades are gone goes on without them and
 * says so, because waiting for them would end it for good.
 */
export function judgeAlerts<Alert extends WaitingAlert>(
  alerts: readonly Alert[],
  { trades, from, through, lostBefore }: Stretch,
  { decimals, quoteDecimals }: Readonly<{ decimals: number; quoteDecimals: number }>,
): readonly Judged<Alert>[] {
  const taken = alerts.filter(({ checkedMs }) => checkedMs >= from && checkedMs < through);
  const groups = [...Map.groupBy(taken, ({ unit, direction }) => `${unit === "price_quote"} ${direction}`).values()].map((group) => {
    const { unit, direction } = group[0]!;
    // The levels a price reaches first come first, so the first one it misses ends the search.
    const way = direction === "above" ? 1 : -1;
    const waiting = group.map((alert) => ({ alert, level: exactDecimal(alert.level)!, coins: exactDecimal(alert.coin_count)! }));
    return { inQuote: unit === "price_quote", way, waiting: waiting.toSorted((left, right) => way * compareExact(multiplyExact(left.level, right.coins), multiplyExact(right.level, left.coins))) };
  });
  const reached = new Map<string, number>();
  const judge = (at: number, inQuote: boolean, price: Exact): void => {
    for (const group of groups) {
      if (group.inQuote !== inQuote) continue;
      for (const { alert, level, coins } of group.waiting) {
        if (group.way * compareExact(multiplyExact(price, coins), level) < 0) break;
        // The trades come newest first, so the last one that reached it is the first there was.
        if (at >= alert.checkedMs) reached.set(alert.alertId, at);
      }
    }
  };
  for (const { timestampMs: at, price: atoms, quoteUsd } of groups.length ? trades : []) {
    const recorded = exactDecimal(atoms);
    if (!recorded?.n) continue;
    const price = shiftExact(recorded, quoteDecimals - decimals);
    judge(at, true, price);
    const rate = exactDecimal(quoteUsd);
    if (rate?.n) judge(at, false, multiplyExact(price, rate));
  }
  return taken.map((alert) => ({ alert, checkedMs: through, reachedMs: reached.get(alert.alertId) ?? null, tradesLost: alert.checkedMs < lostBefore }));
}
