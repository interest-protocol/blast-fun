import { formatVestingAmount } from "@blast/core/modules/vesting/model.ts";
import { compactVestingAmount as compact } from "./amount-display.ts";

export function compactVestingAmount(atoms: bigint, decimals: number): string {
  const short = compact(atoms, decimals);
  if (short.startsWith("<")) return short;
  return short === formatVestingAmount(atoms, decimals)
    ? short : `≈ ${short}`;
}

const summaryFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Short UTC date for the live summary, e.g. "4 Dec 2026, 12:00". */
export function summaryDate(value: bigint | string): string {
  const ms = BigInt(value);
  if (ms > 8_640_000_000_000_000n) return `Unix ${ms} ms`;
  return summaryFormat.format(new Date(Number(ms)));
}

/** Group only whole digits; token precision never passes through Number. */
export function reviewVestingAmount(value: bigint | string, decimals: number | null): string {
  const [whole, fraction] = formatVestingAmount(value, decimals).split(".");
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}
