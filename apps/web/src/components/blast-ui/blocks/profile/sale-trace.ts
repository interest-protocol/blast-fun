import { exactDecimal, unitsAt } from "@blast/core/lib/exact-amount.ts";

export type SalePoint = Readonly<{ minute: number; close: string }>;

// Validated candle closes. Subtract at a common precision before rounding to screen coordinates.
export function saleTrace(points: readonly SalePoint[]) {
  if (points.length < 2) return null;
  const prices = points.map(point => exactDecimal(point.close)!);
  const scale = Math.max(...prices.map(price => price.scale));
  const units = prices.map(price => unitsAt(price, scale, "floor"));
  const min = units.reduce((a, b) => a < b ? a : b);
  const max = units.reduce((a, b) => a > b ? a : b);
  const path = points.map(({ minute }, index) => ({
    x: 6 + minute * 148 / 59,
    y: max === min ? 52 : 94 - Number(units[index] - min) / Number(max - min) * 84,
  }));
  const first = path[0], last = path.at(-1);
  if (!first || !last) return null;
  const line = "M" + path.map(p => p.x + " " + p.y).join("L");
  const change = units[units.length - 1] - units[0];
  const direction = change === 0n ? "Flat" : change > 0n ? "Price up" : "Price down";
  return { first, last, line, direction };
}

// The candle containing the sale can include prices after it. Exclude it entirely.
export function saleHourEnd(timestampMs: number) {
  return Math.floor(timestampMs / 60_000) * 60_000;
}
