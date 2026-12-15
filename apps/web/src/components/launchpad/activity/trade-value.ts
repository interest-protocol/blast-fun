import type { Exact } from "@blast/core/web/exact-amount.ts";

/** Display only. The receipt and transaction keep the original atoms. */
export function compactTradeValue({ n, scale }: Exact, symbol: string) {
  const unit = 10n ** BigInt(scale);
  if (n > 0n && n * 1000n < unit) return `<0.001 ${symbol}`;
  const thousands = n / unit;
  const group = magnitude(thousands);
  const divisor = unit * 1000n ** BigInt(group);
  // Keep the extra digit just below a unit boundary (999.998M, never 1000.00M).
  const nearBoundary = group > 0 && n < 1000n * divisor && n * 200n >= 199999n * divisor;
  const places = nearBoundary || (n < unit && n > 0n) ? 3 : 2;
  const factor = 10n ** BigInt(places);
  const rounded = (n * factor + (nearBoundary ? 0n : divisor / 2n)) / divisor;
  const fraction = String(rounded % factor).padStart(places, "0");
  const text = rounded % factor === 0n && n % divisor === 0n ? "" : "." + fraction;
  return `${rounded / factor}${text}${["", "K", "M", "B", "T"][group]} ${symbol}`;
}

function magnitude(whole: bigint) {
  if (whole >= 1_000_000_000_000n) return 4;
  if (whole >= 1_000_000_000n) return 3;
  if (whole >= 1_000_000n) return 2;
  return whole >= 10_000n ? 1 : 0;
}
