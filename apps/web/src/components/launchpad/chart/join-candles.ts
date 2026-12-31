import { candleBucketStart, comparePrices, sourceCandleInterval, type Candle, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";

import type { StreamChartPage } from "./chart-client.ts";
import { tradedAtPrice, type ChartCandle } from "./chart-model.ts";

export type StoredCandle = Candle & Pick<ChartCandle, "traded">;

export const higher = (a: string, b: string) => comparePrices(a, b) > 0 ? a : b;
export const lower = (a: string, b: string) => comparePrices(a, b) < 0 ? a : b;

function sumDollars(left: string, right: string): string {
  const atoms = (value: string) => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole + fraction.padEnd(18, "0"));
  };
  const sum = (atoms(left) + atoms(right)).toString().padStart(19, "0");
  const fraction = sum.slice(-18).replace(/0+$/, "");
  return sum.slice(0, -18) + (fraction ? `.${fraction}` : "");
}

type Paid = Pick<Candle, "volumeUsd" | "volumeQuote">;

/** The dollars of a candle or a trade. Money that moved for no dollars at all had no rate when it was recorded. */
const knownUsd = ({ volumeUsd, volumeQuote }: Paid) => volumeUsd !== null && volumeQuote > 0n && !/[1-9]/.test(volumeUsd) ? null : volumeUsd;

/** The dollars of two together: only when both have them, as a part of the sum would draw the price too low. One that took no money needs none. */
export function sumUsd(left: Paid, right: Paid): string | null {
  const [earlier, later] = [knownUsd(left), knownUsd(right)];
  if (earlier === null && left.volumeQuote === 0n) return later;
  if (later === null && right.volumeQuote === 0n) return earlier;
  return earlier === null || later === null ? null : sumDollars(earlier, later);
}

/** What a candle's trades reached, as far as it says: apart from the open it took from the one before, when it knows that. */
export const tradedRange = ({ traded, trades, close, high, low }: ChartCandle): Readonly<{ high: string; low: string }> =>
  traded ?? (trades === 1 ? { high: close, low: close } : { high, low });

/** What the parts' trades reached, where they say it is less than the two are drawn over, or that one paid the open's price. */
function joinTraded(earlier: StoredCandle, later: StoredCandle): StoredCandle["traded"] {
  const parts = [earlier, later].filter(({ trades }) => trades > 0);
  const [first = later, second = first] = parts.map(tradedRange);
  const traded = { high: higher(first.high, second.high), low: lower(first.low, second.low) };
  const drawn = { high: higher(earlier.high, later.high), low: lower(earlier.low, later.low) };
  const { open } = earlier;
  const paidOpen = drawn.high !== drawn.low && (drawn.high === open || drawn.low === open) && parts.some((part) => tradedAtPrice(part, open));
  return !paidOpen && traded.high === drawn.high && traded.low === drawn.low ? undefined : traded;
}

function joinCandles(earlier: StoredCandle, later: StoredCandle): StoredCandle {
  return {
    ...later,
    traded: joinTraded(earlier, later),
    bucketStart: earlier.bucketStart,
    open: earlier.open,
    high: higher(earlier.high, later.high),
    low: lower(earlier.low, later.low),
    volumeQuote: earlier.volumeQuote + later.volumeQuote,
    volumeMeme: earlier.volumeMeme + later.volumeMeme,
    volumeUsd: sumUsd(earlier, later),
    buys: earlier.buys + later.buys,
    sells: earlier.sells + later.sells,
    trades: earlier.trades + later.trades,
  };
}

/**
 * Longer candles from shorter ones, as blast-infra derives its own (`candles::derive`), except that a candle has dollars
 * only when all its parts do: a part of the sum over the whole volume would draw its price too low.
 */
export function joinInterval(candles: readonly StoredCandle[], interval: CandleInterval): StoredCandle[] {
  const joined: StoredCandle[] = [];
  for (const candle of candles) {
    const bucketStart = candleBucketStart(interval, candle.bucketStart);
    const last = joined.at(-1);
    if (last?.bucketStart === bucketStart) joined[joined.length - 1] = joinCandles(last, candle);
    else joined.push({ ...candle, bucketStart });
  }
  return joined;
}

/** A page's newest `candles`, with the parts of those alone. */
export function cropPage(page: StreamChartPage, candles: readonly Candle[]): StreamChartPage {
  const from = candles[0]?.bucketStart ?? 0;
  return { ...page, candles, ...(page.parts && { parts: page.parts.filter(({ bucketStart }) => bucketStart >= from) }) };
}

/**
 * A page of longer candles from one of shorter ones. The sizes blast-infra does not make keep the candles it closes
 * (`parts`), so a correction of one of those corrects the whole. Seconds close by themselves and are never corrected.
 */
export function joinedPage(page: StreamChartPage, interval: CandleInterval): StreamChartPage {
  const source = sourceCandleInterval(interval);
  if (source === interval || source === "1s") return { ...page, interval, candles: joinInterval(page.candles, interval), parts: undefined };
  const parts = joinInterval(page.candles, source);
  return { ...page, interval, candles: joinInterval(parts, interval), parts };
}
