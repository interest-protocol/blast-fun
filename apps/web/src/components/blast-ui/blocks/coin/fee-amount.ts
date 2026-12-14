import { groupDigits } from "@blast/core/web/exact-amount.ts";
import { atomsText } from "@blast/core/web/format.ts";

export type FeeUnits = Readonly<{
  symbol: string;
  memeDecimals: number | null;
  coinType?: string | null;
  iconUrl?: string | null;
  quoteSymbol: string;
  quoteDecimals: number | null;
  quoteType?: string | null;
}>;

/** Atomic `value` in whole units: two fractional digits, or four significant ones below 1. */
export function formatAmountShort(value: bigint, decimals: number): string {
  const [whole, fraction = ""] = atomsText(value, decimals).split(".");
  if (whole !== "0" || !fraction) {
    const kept = fraction.slice(0, 2).replace(/0+$/, "");
    return kept ? `${groupDigits(whole!)}.${kept}` : groupDigits(whole!);
  }
  const leading = fraction.match(/^0*/)?.[0]?.length ?? 0;
  return `0.${fraction.slice(0, leading + 4).replace(/0+$/, "")}`;
}
