import type { ChartCandle } from "#web/components/launchpad/chart/chart-model.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";

type TradedBar = Readonly<{ volume: number; rate?: number }>;

/** USD per whole quote coin as a candle traded: its dollar volume over its quote volume. Undefined when no trade had a dollar price. */
export function tradedRate({ volumeUsd, volumeQuote }: Pick<ChartCandle, "volumeUsd" | "volumeQuote">, quoteDecimals = 0): number | undefined {
  return volumeUsd && volumeQuote ? Number(volumeUsd) / Number(shiftDecimal(volumeQuote.toString(), -quoteDecimals)) || undefined : undefined;
}

/** A bar whose rate is under this share of its neighbours' missed the dollars of some trades. A smaller gap can be a real move. */
const WHOLE = .9;

/**
 * Each bar's own USD per quote coin. The dollars of a trade can be missing, which makes its bar's rate too low, so a bar
 * well under both its neighbours is left out, as is one beside a bar without any dollars and well under either. Those,
 * and bars without trades, hold the last rate known, so a closed bar keeps its value while the quote coin ticks; bars
 * before the first take the first. Undefined when none is known.
 */
export function barRates(bars: readonly TradedBar[]): (number | undefined)[] {
  const traded = bars.flatMap(({ volume, rate }, index) => volume > 0 ? [{ index, rate }] : []);
  const priced = traded.flatMap(({ index, rate }, place) => rate ? [{ index, rate, place }] : []);
  const rates = new Map<number, number>();
  priced.forEach(({ index, rate, place }, at) => {
    const before = priced[at - 1];
    const after = priced[at + 1];
    const underBefore = before !== undefined && rate < before.rate * WHOLE;
    const underAfter = after !== undefined && rate < after.rate * WHOLE;
    const besideUnpriced = place > (before?.place ?? -1) + 1 || (after !== undefined && after.place > place + 1);
    const short = besideUnpriced ? underBefore || underAfter : underBefore && underAfter;
    if (!short) rates.set(index, rate);
  });
  let held = rates.values().next().value;
  return bars.map((_, index) => held = rates.get(index) ?? held);
}
