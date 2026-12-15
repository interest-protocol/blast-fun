import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { portfolioValue, type PortfolioSummaryState } from "./portfolio.ts";

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0, roundingMode: "trunc" });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3, roundingMode: "trunc" });

/** Floor before abbreviating large holdings. Never round up into the next unit. */
function figure(value: number | bigint) {
  return (value >= 1_000_000 ? compact : whole).format(value);
}

export function headerToken(atoms: string | undefined, decimals: number): string {
  if (!atoms || !/^\d+$/.test(atoms)) return "—";
  const balance = BigInt(atoms);
  const units = balance / 10n ** BigInt(decimals);
  return balance > 0n && units === 0n ? "<1" : figure(units);
}

export function headerDollars(total: number | null): string | null {
  if (total === null || !Number.isFinite(total)) return null;
  const size = Math.abs(total);
  const dollars = size > 0 && size < 1 ? "<$1" : `$${figure(Math.floor(size))}`;
  return total < 0 ? `−${dollars}` : dollars;
}

export function headerChange(pct: number | undefined) {
  if (pct === undefined || !Number.isFinite(pct)) return null;
  const size = Math.abs(pct);
  const amount = size > 0 && size < 1 ? "<1" : figure(Math.trunc(size));
  if (pct > 0) return { text: `+${amount}%`, dir: "up" } as const;
  if (pct < 0) return { text: `−${amount}%`, dir: "down" } as const;
  return { text: "0%", dir: "flat" } as const;
}

/** Shared by the two header sizes. Drawer figures keep the original precision. */
export function headerWallet(portfolio: PortfolioSummaryState, hidden: boolean) {
  if (hidden) return { value: HIDDEN_AMOUNT, today: null };
  const summary = portfolio.status === "ready" ? portfolio.summary : null;
  const value = headerDollars(summary && portfolioValue(summary));
  return {
    value,
    ...(value !== null && summary?.unpriced_assets ? { hasUnpricedAssets: true } : {}),
    today: value === null ? null : headerChange(summary?.today?.pct),
  };
}
