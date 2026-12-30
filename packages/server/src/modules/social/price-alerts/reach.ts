import { compareExact, exactAtoms, exactDecimal, multiplyExact, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import type { PriceAlertPut, PriceAlertUnit } from "@blast/core/modules/social/contracts/price-alerts.ts";

/** An alert that still waits. Every trade before `checkedMs` was judged for it, or came before it was set. */
export type WaitingAlert = Pick<PriceAlertPut, "unit" | "direction" | "level"> & Readonly<{ alertId: string; checkedMs: number }>;

/**
 * A trade as recorded: its price in quote atoms per coin atom, its size, and what one whole quote coin was worth in dollars
 * when it was made. The engine gives a graduated sale's trades only what all of it was worth.
 */
export type AlertTrade = Readonly<{ timestampMs: number; price: string | null; quoteAmount: bigint; quoteUsd?: string | null; volumeUsd: string | null }>;

/** What a check knows besides the trades themselves. */
export type CheckInputs = Readonly<{
  /** Every trade up to here is served. */
  through: number;
  decimals: number;
  quoteDecimals: number;
  /** Atoms in circulation today, for past prices too: the chart draws its whole market cap line with them. Null when unknown. */
  circulating: string | null;
}>;

/** How far a check got for one alert, and when its level was first reached, if it was. */
export type Judged<Alert> = Readonly<{ alert: Alert; checkedMs: number; reachedMs: number | null }>;

/** Trades whose times run backwards: which of them the alert still needs cannot be told. */
export class TradesUnclear extends Error {
  override readonly name = "PriceAlertTradesUnclear";
}

/** A figure between two exact ones, each a numerator over the same denominator. They differ only by what the engine cut off. */
type Figure = Readonly<{ least: Exact; most: Exact; under: Exact }>;

const ONE: Exact = { n: 1n, scale: 0 };
/** Decimals the engine keeps of a dollar value. It cuts the rest off. */
const USD_PLACES = 18;

const exactly = (value: Exact): Figure => ({ least: value, most: value, under: ONE });
const times = ({ least, most, under }: Figure, by: Exact): Figure => ({ least: multiplyExact(least, by), most: multiplyExact(most, by), under });

/** What one whole quote coin was worth when a trade was made; null when the engine had no price for it. */
function rateOf({ quoteUsd, quoteAmount, volumeUsd }: AlertTrade, quoteDecimals: number): Figure | null {
  const rate = exactDecimal(quoteUsd);
  if (rate) return exactly(rate);
  const usd = exactDecimal(volumeUsd);
  const under = exactAtoms(quoteAmount, quoteDecimals);
  if (!usd || !under?.n) return null;
  // Fewer digits, and not nothing: nothing was cut off.
  return { least: usd, most: usd.scale < USD_PLACES && usd.n > 0n ? usd : { n: shiftUp(usd) + 1n, scale: USD_PLACES }, under };
}

const shiftUp = ({ n, scale }: Exact) => n * 10n ** BigInt(USD_PLACES - scale);

/**
 * One check of a coin's alerts, from its trades handed over newest first.
 *
 * THE rule for every kind of level: a trade reaches it, at the price it was made at, in dollars at that trade's own dollar
 * rate. Nothing else does, so what an alert finds is settled by the coin's trades alone, whoever looks and whenever. A trade
 * the engine had no dollar rate for reaches no level in dollars. A market cap waits until the coins in circulation are known.
 */
export function createCheck<Alert extends WaitingAlert>(alerts: readonly Alert[], { through, decimals, quoteDecimals, circulating }: CheckInputs) {
  const coins = exactAtoms(circulating, decimals);
  const judged = alerts.filter(({ unit }) => unit !== "market_cap_usd" || coins?.n);
  const groups = [...Map.groupBy(judged, ({ unit, direction }) => `${unit} ${direction}`).values()].map((group) => {
    const { unit, direction } = group[0]!;
    // The levels a price reaches first come first, so the first one it misses ends the search.
    const way = direction === "above" ? 1 : -1;
    const waiting = group.map((alert) => ({ alert, level: exactDecimal(alert.level)! }));
    return { unit, way, waiting: waiting.toSorted((left, right) => way * compareExact(left.level, right.level)) };
  });
  const reached = new Map<string, number>();
  /** Every trade from here on is needed. */
  const since = Math.min(...judged.map(({ checkedMs }) => checkedMs));
  let newer = through;
  let whole = judged.length === 0;

  function judge(at: number, unit: PriceAlertUnit, figure: Figure): void {
    for (const group of groups) {
      if (group.unit !== unit) continue;
      // Where the engine cut a figure off, only what is certainly past the level counts.
      const value = group.way > 0 ? figure.least : figure.most;
      for (const { alert, level } of group.waiting) {
        if (group.way * compareExact(value, multiplyExact(level, figure.under)) < 0) break;
        // The trades come newest first, so the last one that reached it is the first there was.
        if (at >= alert.checkedMs) reached.set(alert.alertId, at);
      }
    }
  }

  return {
    /** Whether no older trade is needed. */
    whole: () => whole,
    trade(trade: AlertTrade): void {
      const at = trade.timestampMs;
      if (at > newer) throw new TradesUnclear();
      newer = at;
      whole ||= at < since;
      const atoms = exactDecimal(trade.price);
      if (!atoms?.n) return;
      const price = shiftExact(atoms, quoteDecimals - decimals);
      judge(at, "price_quote", exactly(price));
      const rate = rateOf(trade, quoteDecimals);
      if (!rate) return;
      const usd = times(rate, price);
      judge(at, "price_usd", usd);
      if (coins?.n) judge(at, "market_cap_usd", times(usd, coins));
    },
    /** What was found, once every trade that is needed was handed over. */
    done: (): readonly Judged<Alert>[] => judged.map((alert) => ({ alert, checkedMs: Math.max(alert.checkedMs, through), reachedMs: reached.get(alert.alertId) ?? null })),
  };
}
