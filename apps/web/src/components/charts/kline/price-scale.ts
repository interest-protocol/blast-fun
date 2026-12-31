import type { AxisRange } from "klinecharts";

/** How the price axis spaces its prices: evenly, evenly with the change since the first candle in view, or by ratio. */
export const PRICE_SCALES = ["plain", "percent", "log"] as const;
export type PriceScale = (typeof PRICE_SCALES)[number];

export const parsePriceScale = (saved: string | null): PriceScale => PRICE_SCALES.find(scale => scale === saved) ?? "plain";

/** The library knows an axis by name: one for each unit and scale. */
export const scaledAxis = (unit: string, scale: PriceScale) => scale === "plain" ? unit : `${unit}:${scale}`;
export const axisUnit = (name: string) => name.split(":")[0]!;

const SMALLEST = 1e-30;
/** The library's own log axis takes log(1 + price), which is a plain axis for a price under a dollar. */
export const toLog = (price: number) => Math.log10(Math.max(price, SMALLEST));
export const fromLog = (real: number) => 10 ** real;

type Prices = Readonly<{ from: number; to: number }>;
type Spaced = Pick<AxisRange, "from" | "range" | "realFrom" | "realRange">;

/** A percent axis is even in price, so a price's place on it needs no opening price. */
export const toPercent = (price: number, { from, range, realFrom, realRange }: Spaced) => range ? realFrom + (price - from) / range * realRange : realFrom;
export const fromPercent = (real: number, { from, range, realFrom, realRange }: Spaced) => realRange ? from + (real - realFrom) / realRange * range : from;

/**
 * The axis over the prices `from` to `to`, as the library wants it for this scale. `base`: the price that reads 0%.
 * `lowest`: the lowest price in view. A log axis has no zero, so a band or an average under it leaves that axis there.
 */
export function scaledRange(prices: Prices, scale: PriceScale, base: number, lowest: number): AxisRange {
  const { to } = prices;
  const from = scale !== "log" || prices.from > 0 ? prices.from : lowest > 0 ? Math.min(lowest, to) : to / 10;
  const change = (price: number) => base > 0 ? (price - base) / base * 100 : price;
  const real = scale === "log" ? toLog : scale === "percent" ? change : Number;
  const realFrom = real(from), realTo = real(to), realRange = realTo - realFrom;
  const display = scale === "percent" ? { displayFrom: realFrom, displayTo: realTo, displayRange: realRange } : { displayFrom: from, displayTo: to, displayRange: to - from };
  return { from, to, range: to - from, realFrom, realTo, realRange, ...display };
}

/** Where a price stands on a log axis `height` px tall, from its top. */
export const logPlace = ({ realFrom, realRange }: Pick<AxisRange, "realFrom" | "realRange">, height: number) => (price: number) =>
  Math.round((1 - (toLog(price) - realFrom) / realRange) * height);

type Tick = Readonly<{ coord: number; value: number | string; text: string }>;

/** Px between two numbers of a log axis at least. */
const LOG_ROOM = 40;
const STEPS = [1, 1.5, 2, 3, 5, 7] as const;

/**
 * The numbers of a log axis. Even steps crowd at the top of a tall range and leave its foot bare, so past twice the lowest
 * price they are round numbers of each power of ten, as many as have room.
 */
export function logTicks({ from, to, realFrom, realRange }: Prices & Pick<AxisRange, "realFrom" | "realRange">, height: number, even: readonly Tick[], write: (price: number) => string): readonly Tick[] {
  if (!(from > 0) || to / from < 2 || !(realRange > 0)) return even;
  const place = logPlace({ realFrom, realRange }, height);
  const powers = Array.from({ length: Math.ceil(toLog(to)) - Math.floor(toLog(from)) + 1 }, (_, index) => Math.floor(toLog(from)) + index);
  const round = powers.flatMap(power => STEPS.map(step => ({ step, price: Number(`${step}e${power}`) }))).filter(({ price }) => price >= from && price <= to);
  const kept: { price: number; coord: number }[] = [];
  // Whole powers first, then halves, thirds and the rest where there is still room.
  for (const wanted of [1, 3, 2, 5, 1.5, 7]) {
    for (const { step, price } of round) {
      const coord = place(price);
      if (step === wanted && coord > 12 && coord < height - 12 && kept.every(tick => Math.abs(tick.coord - coord) >= LOG_ROOM)) kept.push({ price, coord });
    }
  }
  return kept.sort((one, other) => one.price - other.price).map(({ price, coord }) => ({ coord, value: price, text: write(price) }));
}

/** A percent as the axis writes it, with a true minus: +12.5%, −0.4%, 0%. */
export function percentText(value: number, places = 2): string {
  const size = Math.round(Math.abs(value) * 10 ** places) / 10 ** places;
  const text = size.toLocaleString("en-US", size >= 1e5 ? { notation: "compact", maximumSignificantDigits: 4 } : { maximumSignificantDigits: 15 });
  return text === "0" ? "0%" : `${value > 0 ? "+" : "\u2212"}${text}%`;
}

/** The numbers of a percent axis: even steps, each with the decimals its step needs, and the price it stands on as its value. */
export function percentTicks(ticks: readonly Tick[], range: Spaced): readonly Tick[] {
  const step = ticks.length > 1 ? Math.abs(Number(ticks[1]!.value) - Number(ticks[0]!.value)) : 1;
  const places = [0, 1, 2, 3, 4, 5].find(count => Math.abs(step - Math.round(step * 10 ** count) / 10 ** count) < step / 100) ?? 6;
  return ticks.map(({ coord, value }) => ({ coord, value: fromPercent(Number(value), range), text: percentText(Number(value), places) }));
}
