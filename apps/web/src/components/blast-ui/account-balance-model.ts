import { cents, HIDDEN_AMOUNT, qty, signPct } from "@blast/core/lib/format.ts";
import type { PortfolioSummary, PortfolioSummaryState, TodayMove, WalletCoin } from "./portfolio";

export const PARTIAL_BALANCE_NOTE = "Some assets have no price and aren’t included in these values.";

export function figureText(value: number | null | undefined, portfolio: PortfolioSummaryState, hidden: boolean): string {
  if (hidden) return HIDDEN_AMOUNT;
  if (value != null) return cents(value);
  if (portfolio.status === "loading") return "Loading…";
  return "Unavailable";
}

export function balanceAmount(portfolio: PortfolioSummaryState, hidden: boolean): string {
  const summary = portfolio.status === "ready" ? portfolio.summary : null;
  if (!hidden && summary?.unpriced_assets) {
    return summary.known_value_usd == null ? "Portfolio" : cents(summary.known_value_usd);
  }
  return figureText(summary?.total_usd, portfolio, hidden);
}

/** Today's move under the total, toned for colour; none while hidden or unknown. */
export function todayText(today: TodayMove | null, hidden: boolean): Readonly<{ text: string; tone: "up" | "down" }> | null {
  if (hidden || !today || Math.abs(today.usd) < 0.005) return null;
  const sign = today.usd > 0 ? "+" : "−";
  return { text: `${sign}${cents(Math.abs(today.usd))} (${signPct(today.pct)})`, tone: today.usd > 0 ? "up" : "down" };
}

/** Coins in full; a dust balance reads <0.01, never 0. */
function coinAmount(units: number): string {
  return units > 0 && units < 0.01 ? "<0.01" : qty(units);
}

/** The wallet's SUI and USDC rows: amount in coins and in dollars. Both rows show while loading so nothing shifts. */
export function walletRows(wallet: PortfolioSummary["wallet"], hidden: boolean): readonly Readonly<{ key: "sui" | "usdc"; symbol: string; amount: string; usd: string | null }>[] {
  const row = (key: "sui" | "usdc", symbol: string, coin: WalletCoin | undefined) => ({
    key,
    symbol,
    amount: hidden ? HIDDEN_AMOUNT : coin ? coinAmount(coin.units) : "—",
    usd: hidden || coin?.usd == null ? null : cents(coin.usd),
  });
  return [row("sui", "SUI", wallet?.sui), row("usdc", "USDC", wallet?.usdc)];
}

/**
 * Why the popover shows no full total, in one plain sentence, and whether
 * trying again can help (WS-4). A priced subtotal says what it leaves out;
 * prices that do not exist yet are not an error, so they offer no retry.
 */
export function balanceNote(portfolio: PortfolioSummaryState, hidden: boolean): Readonly<{ title?: string; text: string; retry: boolean }> | null {
  if (hidden) return null;
  if (portfolio.status === "unavailable") return { title: "Your balance didn’t load", text: "Your coins are safe.", retry: true };
  if (portfolio.status !== "ready" || portfolio.summary.total_usd != null) return null;
  const { summary } = portfolio;
  if (summary.unpriced_assets) {
    return summary.known_value_usd != null
      ? { text: PARTIAL_BALANCE_NOTE, retry: false }
      : { text: "Your coins have no USD price yet, so there is no total.", retry: false };
  }
  return { title: "Part of your balance didn’t load", text: "Your coins are safe.", retry: true };
}

const compactUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });

export function compactBalanceAmount(summary: Extract<PortfolioSummaryState, { status: "ready" }>["summary"] | null, hidden: boolean, fallback: string) {
  const value = summary?.total_usd ?? summary?.known_value_usd;
  if (hidden) return fallback;
  if (value == null) return fallback;
  if (summary?.unpriced_assets && (summary.known_value_usd ?? 0) <= 0) return fallback;
  if (value > 0 && value < 0.005) return fallback;
  return compactUsd.format(value);
}

/** The trigger and its popup use the same presentation of the current balance. */
export function balancePresentation(portfolio: PortfolioSummaryState, hidden: boolean) {
  const summary = portfolio.status === "ready" ? portfolio.summary : null;
  const amount = balanceAmount(portfolio, hidden);
  const note = balanceNote(portfolio, hidden);
  const partialNote = note?.retry === false ? note.text : null;
  return {
    amount,
    compactAmount: compactBalanceAmount(summary, hidden, amount),
    note,
    partialNote,
    showLoading: !hidden && portfolio.status === "loading",
    showPartial: partialNote !== null && amount !== "Portfolio",
  };
}
