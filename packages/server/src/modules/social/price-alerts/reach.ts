import { normalizeStructTag } from "@mysten/sui/utils";
import { compareExact, exactAtoms, exactDecimal, multiplyExact, shiftExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import type { PriceAlertPut, PriceAlertUnit } from "@blast/core/modules/social/contracts/price-alerts.ts";

/** An alert that still waits. Everything before `checkedMs` was judged for it, or came before it was set. */
export type WaitingAlert = Pick<PriceAlertPut, "unit" | "direction" | "level"> & Readonly<{ alertId: string; checkedMs: number }>;

/** A trade as recorded: the coin type it was paid in, its price in atoms of that per coin atom, its size, and what that was worth in dollars then. */
export type AlertTrade = Readonly<{ timestampMs: number; quote?: string | null; price: string | null; quoteAmount: bigint; volumeUsd: string | null }>;

/** The quote coin's dollar price as the indexer had it: published at `asOf`, and still its newest one at `seenAt`. */
export type QuoteRate = Readonly<{ asOf: number; seenAt: number; usd: string }>;

/** What a check knows besides the trades themselves. */
export type CheckInputs = Readonly<{
  /** Every trade up to here is served. */
  through: number;
  /** Oldest first. */
  rates: readonly QuoteRate[];
  decimals: number;
  /** What the coin's chart is priced in. */
  quote: Readonly<{ coinType: string; decimals: number }>;
  /** Atoms in circulation today, for past prices too: the chart draws its whole market cap line with them. Null when unknown. */
  circulating: string | null;
}>;

/** How far a check got for one alert, and when its level was first reached, if it was. */
export type Judged<Alert> = Readonly<{ alert: Alert; checkedMs: number; reachedMs: number | null }>;

/** Trades that cannot be judged: their times run backwards, or what one was paid in is not known. */
export class TradesUnclear extends Error {
  override readonly name = "PriceAlertTradesUnclear";
}

/**
 * THE rule for every kind of level: the time up to which all it is made of is known, or null while a part is missing. An
 * alert is judged only when this is known, and its check never moves past it, so what arrives late is still judged.
 *
 * A rate is published some time before the indexer has it. The next one can therefore still be dated right after the newest
 * one known, and dollars are known no further than that. The price view drops a rate after two minutes, so neither is an
 * alert ever further behind than that.
 */
function knownTo(unit: PriceAlertUnit, { through, rates, circulating }: CheckInputs): number | null {
  if (unit === "price_quote") return through;
  const newest = rates.at(-1);
  if (!newest || (unit === "market_cap_usd" && !exactAtoms(circulating, 0)?.n)) return null;
  return Math.min(through, newest.asOf);
}

/** A figure between two exact ones, each a numerator over the same denominator. They differ only by what the engine cut off. */
type Figure = Readonly<{ least: Exact; most: Exact; under: Exact }>;

const ONE: Exact = { n: 1n, scale: 0 };
/** Decimals the engine keeps of a dollar value. It cuts the rest off. */
const USD_PLACES = 18;

const exactly = (value: Exact): Figure => ({ least: value, most: value, under: ONE });
const times = ({ least, most, under }: Figure, by: Exact): Figure => ({ least: multiplyExact(least, by), most: multiplyExact(most, by), under });

/** What one whole quote coin was worth when it was traded, from the trade's own dollar value; null when the engine has none. */
function ownRate({ quoteAmount, volumeUsd }: AlertTrade, quoteDecimals: number): Figure | null {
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
 * A level in the quote coin is reached by a trade, and by nothing else. One in dollars is reached by a trade at its own
 * recorded value, by a trade while a rate was the newest one, and by a new rate, which gives the last trade before it
 * another value: the coin that rests is worth more or less whenever its quote moves.
 */
export function createCheck<Alert extends WaitingAlert>(alerts: readonly Alert[], inputs: CheckInputs) {
  const { through, decimals, circulating } = inputs;
  const quote = normalizeStructTag(inputs.quote.coinType);
  const judged = alerts.flatMap((alert) => {
    const known = knownTo(alert.unit, inputs);
    return known === null ? [] : [{ alert, known, level: exactDecimal(alert.level)! }];
  });
  const groups = [...Map.groupBy(judged, ({ alert: { unit, direction } }) => `${unit} ${direction}`).values()].map((group) => {
    const { unit, direction } = group[0]!.alert;
    // The levels a price reaches first come first, so the first one it misses ends the search.
    const way = direction === "above" ? 1 : -1;
    return { unit, way, waiting: group.toSorted((left, right) => way * compareExact(left.level, right.level)) };
  });
  const coins = exactAtoms(circulating, decimals);
  const rates = inputs.rates.toReversed().map(({ usd, ...rate }) => ({ ...rate, usd: exactDecimal(usd) }));
  const reached = new Map<string, number>();
  /** Every trade from here on is needed, and the last one before. */
  const since = Math.min(...judged.map(({ alert }) => alert.checkedMs));
  let newer = through;
  let whole = judged.length === 0;
  /** The newest rate that is not dated after the trades handed over so far. */
  let next = 0;

  function judge(at: number, unit: PriceAlertUnit, figure: Figure): void {
    for (const group of groups) {
      if (group.unit !== unit) continue;
      // Where the engine cut a figure off, only what is certainly past the level counts.
      const value = group.way > 0 ? figure.least : figure.most;
      for (const { alert, level } of group.waiting) {
        if (group.way * compareExact(value, multiplyExact(level, figure.under)) < 0) break;
        if (at >= alert.checkedMs) reached.set(alert.alertId, Math.min(at, reached.get(alert.alertId) ?? at));
      }
    }
  }
  function judgeDollars(at: number, price: Exact, rate: Figure): void {
    const usd = times(rate, price);
    judge(at, "price_usd", usd);
    if (coins?.n) judge(at, "market_cap_usd", times(usd, coins));
  }

  return {
    /** Whether no older trade is needed. One from before the alerts is: it is the price until the first one after. */
    whole: () => whole,
    trade(trade: AlertTrade): void {
      const at = trade.timestampMs;
      // Which trade was the last one before a rate rests on this order.
      if (at > newer || !trade.quote) throw new TradesUnclear();
      newer = at;
      // A pool that is paid in another coin is not on this coin's chart.
      if (trade.quote !== inputs.quote.coinType && normalizeStructTag(trade.quote) !== quote) return;
      const atoms = exactDecimal(trade.price);
      if (!atoms?.n) return;
      whole ||= at < since;
      const price = shiftExact(atoms, inputs.quote.decimals - decimals);
      judge(at, "price_quote", exactly(price));
      const own = ownRate(trade, inputs.quote.decimals);
      if (own) judgeDollars(at, price, own);
      // This is the last trade before the rates dated since.
      for (; next < rates.length && rates[next]!.asOf >= at; next += 1) {
        const { asOf, usd } = rates[next]!;
        if (usd && asOf <= through) judgeDollars(asOf, price, exactly(usd));
      }
      // And it was made while these, dated before it, were the newest.
      for (let index = next; index < rates.length && rates[index]!.seenAt >= at; index += 1) {
        const { usd } = rates[index]!;
        if (usd) judgeDollars(at, price, exactly(usd));
      }
    },
    /** What was found, once every trade that is needed was handed over. */
    done: (): readonly Judged<Alert>[] => judged.map(({ alert, known }) => ({
      alert, checkedMs: Math.max(alert.checkedMs, known), reachedMs: reached.get(alert.alertId) ?? null,
    })),
  };
}
