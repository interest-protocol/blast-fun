import { fieldNumber, qty, shortQty } from "@blast/core/lib/format.ts";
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

/** The same move where there is little room, in seven characters at most: +12.34%, +123.4%, +1,234%, +12.3K%. */
export function shortChange(change: number) {
  const percent = Math.abs(change) / 100;
  if (percent < 100) return formatChange(change);
  const whole = Math.round(percent);
  return `${change > 0 ? "+" : MINUS}${percent < 999.95 ? fieldNumber(percent, 1) : whole < 10_000 ? qty(whole) : shortQty(whole)}%`;
}
