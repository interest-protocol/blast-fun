import type { AxisRange } from "klinecharts";

/** How the price axis spaces its prices: evenly, evenly with the change since the first candle in view, or by ratio. */
export const PRICE_SCALES = ["plain", "percent", "log"] as const;
export type PriceScale = (typeof PRICE_SCALES)[number];

export const parsePriceScale = (saved: string | null): PriceScale => PRICE_SCALES.find(scale => scale === saved) ?? "plain";

/** The library knows an axis by name: one for each unit and scale. */
export const scaledAxis = (unit: string, scale: PriceScale) => scale === "plain" ? unit : `${unit}:${scale}`;
export const axisUnit = (name: string) => name.split(":")[0]!;

/** Prices past these are no coin's. The library writes at most 100 decimals, and a range far past them stops it. */
const SMALLEST = 1e-60, LARGEST = 1e60;
/** The library's own log axis takes log(1 + price), which is a plain axis for a price under a dollar. */
export const toLog = (price: number) => Math.log10(Math.max(price, SMALLEST));
export const fromLog = (real: number) => 10 ** real;

type Prices = Readonly<{ from: number; to: number }>;

/** Whether a range the viewer dragged to can still be drawn. On a log axis a price of 0 is a height nothing reaches. */
export const drawable = ({ from, to }: Prices, realFrom: number) =>
  from < to && Math.abs(from) <= LARGEST && Math.abs(to) <= LARGEST && (from !== 0 || realFrom === 0 || realFrom === -100) && !(from > 0 && from < SMALLEST);
type Spaced = Pick<AxisRange, "from" | "range" | "realFrom" | "realRange">;

/** A percent axis is even in price, so a price's place on it needs no opening price. */
export const toPercent = (price: number, { from, range, realFrom, realRange }: Spaced) => range ? realFrom + (price - from) / range * realRange : realFrom;
export const fromPercent = (real: number, { from, range, realFrom, realRange }: Spaced) => realRange ? from + (real - realFrom) / realRange * range : from;

/**
 * The axis over the prices `from` to `to`, as the library wants it for this scale. `base`: the price that reads 0%; without
 * one the axis is even and has no percents to show. `lowest`: the lowest price above zero in view. A log axis has no zero,
 * so a band or an average under it leaves that axis there.
 */
export function scaledRange(prices: Prices, scale: PriceScale, base: number, lowest: number): AxisRange {
  const { to } = prices;
  const from = scale !== "log" || prices.from > 0 ? prices.from : lowest > 0 && lowest < to ? lowest : to / 10;
  const change = (price: number) => base > 0 ? (price - base) / base * 100 : price;
  const real = scale === "log" ? toLog : scale === "percent" ? change : Number;
  const realFrom = real(from), realTo = real(to), realRange = realTo - realFrom;
  const display = scale === "percent" ? { displayFrom: realFrom, displayTo: realTo, displayRange: realRange } : { displayFrom: from, displayTo: to, displayRange: to - from };
  return { from, to, range: to - from, realFrom, realTo, realRange, ...display };
}

/** Where a price stands on a log axis `height` px tall, from its top. */
export const logPlace = ({ realFrom, realRange }: Pick<AxisRange, "realFrom" | "realRange">, height: number) => (price: number) =>
  Math.round((1 - (toLog(price) - realFrom) / realRange) * height);

/** The lowest price above zero that these candles and prices reach; Infinity without one. */
export const lowestPrice = (bars: readonly Readonly<{ open: number; high: number; low: number; close: number }>[], prices: readonly (number | null | undefined)[]) =>
  Math.min(...bars.map(({ open, high, low, close }) => low > 0 ? low : Math.min(...[open, close, high].filter(price => price > 0))), ...prices.filter(price => price != null && price > 0) as number[]);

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

/** A percent as the axis writes it, with a true minus: +12.5%, −0.4%, 0%. Only a price of nothing is −100%: −99.997% keeps its decimals. */
export function percentText(value: number, places = 2): string {
  const exact = value > -100 && value < -99 ? Math.min(12, Math.max(places, 1 - Math.floor(Math.log10(100 + value)))) : places;
  const size = Math.round(Math.abs(value) * 10 ** exact) / 10 ** exact;
  const text = size.toLocaleString("en-US", size >= 1e5 ? { notation: "compact", maximumSignificantDigits: 4 } : { maximumSignificantDigits: 15 });
  return text === "0" ? "0%" : `${value > 0 ? "+" : "\u2212"}${text}%`;
}

/** The decimals that a step between two numbers of a percent axis needs. */
export function percentPlaces(ticks: readonly Tick[]): number {
  const step = ticks.length > 1 ? Math.abs(Number(ticks[1]!.value) - Number(ticks[0]!.value)) : 1;
  return [0, 1, 2, 3, 4, 5].find(count => Math.abs(step - Math.round(step * 10 ** count) / 10 ** count) < step / 100) ?? 6;
}

/** The numbers of a percent axis: even steps, each with the decimals its step needs, and the price it stands on as its value. */
export function percentTicks(ticks: readonly Tick[], range: Spaced): readonly Tick[] {
  const places = percentPlaces(ticks);
  return ticks.map(({ coord, value }) => ({ coord, value: fromPercent(Number(value), range), text: percentText(Number(value), places) }));
}
