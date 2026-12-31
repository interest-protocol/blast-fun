import { compareExact, exactDecimal, multiplyExact, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { PriceAlertPut } from "@blast/core/modules/social/contracts/price-alerts.ts";

/**
 * An alert that still waits: for `coin_count` coins to be worth `level`. That is 1 for a price, and for a market cap the coins
 * there were when it was set. Every trade before `checkedMs` was judged for it, or came before it was set.
 */
export type WaitingAlert = Pick<PriceAlertPut, "unit" | "direction" | "level"> & Readonly<{ alertId: string; coin_count: string; checkedMs: number }>;

/** A trade as recorded: its price in quote atoms per coin atom, and what one whole quote coin was worth in dollars when it was made. */
export type AlertTrade = Readonly<{ cursor: string; timestampMs: number; price: string | null; quoteUsd?: string | null }>;

/** What a check knows besides the trades themselves. */
export type CheckInputs = Readonly<{
  /** Every trade up to here is served. */
  through: number;
  decimals: number;
  quoteDecimals: number;
}>;

/** How far a check got for one alert, and when its level was first reached, if it was. */
export type Judged<Alert> = Readonly<{ alert: Alert; checkedMs: number; reachedMs: number | null }>;

/** Trades that do not go back in time one by one, such as a page served twice: which of them an alert still needs cannot be told. */
export class TradesUnclear extends Error {
  override readonly name = "PriceAlertTradesUnclear";
}

/**
 * One check of a coin's alerts, from its trades handed over newest first. Each alert is judged once all it needs was handed
 * over, whatever the others still need.
 *
 * THE rule for every kind of level: a trade reaches it, at the price it was made at, in dollars at that trade's own dollar
 * rate. Nothing else does, so what an alert finds is settled by the coin's trades alone, whoever looks and whenever. A trade
 * that the engine gave no dollar rate, or one of zero, reaches no level in dollars. A market cap is one fixed price from the
 * moment it was set: burns and unlocks since then do not move it.
 */
export function createCheck<Alert extends WaitingAlert>(alerts: readonly Alert[], { through, decimals, quoteDecimals }: CheckInputs) {
  const groups = [...Map.groupBy(alerts, ({ unit, direction }) => `${unit === "price_quote"} ${direction}`).values()].map((group) => {
    const { unit, direction } = group[0]!;
    // The levels a price reaches first come first, so the first one it misses ends the search.
    const way = direction === "above" ? 1 : -1;
    const waiting = group.map((alert) => ({ alert, level: exactDecimal(alert.level)!, coins: exactDecimal(alert.coin_count)! }));
    return { inQuote: unit === "price_quote", way, waiting: waiting.toSorted((left, right) => way * compareExact(multiplyExact(left.level, right.coins), multiplyExact(right.level, left.coins))) };
  });
  const reached = new Map<string, number>();
  const open = new Set(alerts);
  /** Every trade from this time on was handed over. */
  let since = through + 1;
  let last: Pick<AlertTrade, "cursor" | "timestampMs"> | undefined;

  function judge(at: number, inQuote: boolean, price: Exact): void {
    for (const group of groups) {
      if (group.inQuote !== inQuote) continue;
      for (const { alert, level, coins } of group.waiting) {
        if (group.way * compareExact(multiplyExact(price, coins), level) < 0) break;
        // The trades come newest first, so the last one that reached it is the first there was.
        if (at >= alert.checkedMs) reached.set(alert.alertId, at);
      }
    }
  }

  return {
    /** The alerts that are not judged yet. */
    open: (): ReadonlySet<Alert> => open,
    /** Leaves out the alerts that no longer stand. */
    keep(stands: (alert: Alert) => boolean): void {
      for (const alert of open) if (!stands(alert)) open.delete(alert);
    },
    /** The next older trades. Takes all of them or, when they cannot be right, none. */
    trades(page: readonly AlertTrade[]): void {
      let newer = last;
      for (const trade of page) {
        if (trade.timestampMs > (newer?.timestampMs ?? through) || (newer && compareEventCursors(trade.cursor, newer.cursor) >= 0)) throw new TradesUnclear();
        newer = trade;
      }
      last = newer;
      for (const { timestampMs: at, price: atoms, quoteUsd } of page) {
        // Others of the same millisecond may follow.
        since = at + 1;
        const recorded = exactDecimal(atoms);
        if (!recorded?.n) continue;
        const price = shiftExact(recorded, quoteDecimals - decimals);
        judge(at, true, price);
        const rate = exactDecimal(quoteUsd);
        if (rate?.n) judge(at, false, multiplyExact(price, rate));
      }
    },
    /** No trade from `ms` on is left to hand over. */
    allSince(ms: number): void {
      since = Math.min(since, ms);
    },
    /** What was found for the alerts whose every trade was handed over. Each is given once. */
    take(): readonly Judged<Alert>[] {
      const whole = [...open].filter(({ checkedMs }) => checkedMs >= since);
      whole.forEach((alert) => open.delete(alert));
      return whole.map((alert) => ({ alert, checkedMs: Math.max(alert.checkedMs, through), reachedMs: reached.get(alert.alertId) ?? null }));
    },
  };
}
