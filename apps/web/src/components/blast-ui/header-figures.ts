import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { portfolioValue, type PortfolioSummaryState } from "./portfolio.ts";

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0, roundingMode: "trunc" });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3, roundingMode: "trunc" });

/** Floor before abbreviating large holdings. Never round up into the next unit. */
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 0, roundingMode: "trunc" });

function figure(value: number | bigint, tight = false) {
  if (tight) return short.format(value);
  return (value >= 1_000_000 ? compact : whole).format(value);
}

/** A balance under 100 keeps up to three figures (2.41, 10.9), cut down as integers: Firefox 111 has no `roundingMode`. */
export function headerToken(atoms: string | undefined, decimals: number): string {
  if (!atoms || !/^\d+$/.test(atoms)) return "—";
  const balance = BigInt(atoms);
  const unit = 10n ** BigInt(decimals);
  if (balance >= 100n * unit) return figure(balance / unit);
  const steps = balance >= 10n * unit ? 10n : 100n;
  const cut = balance * steps / unit;
  return balance > 0n && cut === 0n ? "<0.01" : String(Number(cut) / Number(steps));
}

/** An amount with its coin, as short as a balance: `1.2 USDC`. */
export function headerAmount(atoms: bigint, { symbol, decimals }: Readonly<{ symbol: string; decimals: number }>): string {
  return `${headerToken(atoms.toString(), decimals)} ${symbol}`;
}

export function headerDollars(total: number | null, tight = false): string | null {
  if (total === null || !Number.isFinite(total)) return null;
  const size = Math.abs(total);
  const dollars = size > 0 && size < 1 ? "<$1" : `$${figure(Math.floor(size), tight)}`;
  return total < 0 ? `−${dollars}` : dollars;
}

export function headerChange(pct: number | undefined, tight = false) {
  if (pct === undefined || !Number.isFinite(pct)) return null;
  const size = Math.abs(pct);
  const amount = size > 0 && size < 1 ? "<1" : figure(Math.trunc(size), tight);
  if (pct > 0) return { text: `+${amount}%`, dir: "up" } as const;
  if (pct < 0) return { text: `−${amount}%`, dir: "down" } as const;
  return { text: "0%", dir: "flat" } as const;
}

/** Shared by the two header sizes. Drawer figures keep the original precision. */
export function headerWallet(portfolio: PortfolioSummaryState, hidden: boolean, phone = false) {
  if (hidden) return { value: HIDDEN_AMOUNT, today: null };
  const summary = portfolio.status === "ready" ? portfolio.summary : null;
  const total = summary && portfolioValue(summary);
  const value = headerDollars(total);
  // An older total has no move of today.
  const today = value === null || summary?.outdated ? null : headerChange(summary?.today?.pct);
  // Only abbreviate long pairs that cannot share the narrowest phone slot.
  const starred = Boolean(summary?.unpriced_assets || summary?.outdated);
  const tight = phone && value && today && value.length + today.text.length + Number(starred) > 12;
  return {
    value: tight ? headerDollars(total, true) : value,
    ...(value !== null && summary?.unpriced_assets ? { hasUnpricedAssets: true } : {}),
    ...(value !== null && summary?.outdated ? { outdated: true } : {}),
    today: tight ? headerChange(summary?.today?.pct, true) : today,
  };
}
