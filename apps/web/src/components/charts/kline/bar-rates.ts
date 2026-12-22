import type { ChartCandle } from "#web/components/launchpad/chart/chart-model.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";

type TradedBar = Readonly<{ volume: number; rate?: number }>;

/** USD per whole quote coin as a candle traded: its dollar volume over its quote volume. Undefined when no trade had a dollar price. */
export function tradedRate({ volumeUsd, volumeQuote }: Pick<ChartCandle, "volumeUsd" | "volumeQuote">, quoteDecimals = 0): number | undefined {
  return volumeUsd && volumeQuote ? Number(volumeUsd) / Number(shiftDecimal(volumeQuote.toString(), -quoteDecimals)) || undefined : undefined;
}

/** A rate under this share of both its neighbours' is a sum some trades are missing from, not a move in the quote coin. */
const PARTLY_PRICED = .7;

/**
 * Each bar's own USD per quote coin. Some trades have no dollar price, so a bar that traded beside one without any, or
 * reads far under both its neighbours, may count them short. Those bars and untraded ones hold the last whole rate, and bars
 * before the first take the first. Undefined throughout when no bar has one.
 */
export function barRates(bars: readonly TradedBar[]): (number | undefined)[] {
  const newest = bars.at(-1);
  const whole = bars.map(({ rate }, index) => {
    // Live trades arrive before their dollar price, so a newest bar without one says nothing about the bar before it.
    const beside = [bars[index - 1], bars[index + 1]].flatMap((bar) => bar && bar.volume > 0 && (bar.rate || bar !== newest) ? [bar.rate ?? 0] : []);
    if (!rate || beside.includes(0)) return undefined;
    return beside.length === 2 && beside.every((other) => rate < other * PARTLY_PRICED) ? undefined : rate;
  });
  let held = whole.find((rate) => rate !== undefined);
  return whole.map((rate) => held = rate ?? held);
}
