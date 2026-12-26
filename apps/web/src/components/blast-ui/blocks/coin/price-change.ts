import { MINUS } from "@blast/core/web/format.ts";

export function priceDirection(change: number) {
  return change > 0 ? "up" : change < 0 ? "down" : undefined;
}

/** A move in basis points as a signed percent with a true minus: `+3.42%`, `−1.20%`, `0.00%` (a move that rounds to nothing carries no sign). */
export function formatChange(change: number) {
  const text = (Math.abs(change) / 100).toFixed(2);
  const sign = !/[1-9]/.test(text) ? "" : change > 0 ? "+" : MINUS;
  return `${sign}${text}%`;
}
