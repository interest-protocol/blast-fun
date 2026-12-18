import { readablePrice, readableUsd } from "#web/lib/market-format.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import type {
  SmartMoneyScore,
  SmartMoneyFill,
} from "@blast/core/modules/social/contracts/smart-money.ts";
import type {
  HomeTrader,
  HomeTraderHolding,
} from "@blast/core/modules/social/contracts/home.ts";
import Decimal from "decimal.js";

export type Player = SmartMoneyScore & {
  wallet: string;
  realizedUsd: string;
  rank: number;
};
/** A board row's account as the public profile names it. */
export type Account = Readonly<{
  name: string;
  handle: string | null;
  callsign: string | null;
  avatarUrl: string | null;
  path: string | null;
}>;
export function accountOf(trader: HomeTrader): Account {
  const actor = trader.actor;
  return actor.type === "account"
    ? {
        name: actor.display_name ?? "@" + actor.callsign,
        handle: actor.display_name ? "@" + actor.callsign : null,
        callsign: actor.callsign,
        avatarUrl: actor.avatar_url,
        path: actor.path,
      }
    : {
        name: actor.short,
        handle: null,
        callsign: null,
        avatarUrl: null,
        path: null,
      };
}

/** The holdings the account shares, largest first. */
export function shownHoldings(trader: HomeTrader): readonly HomeTraderHolding[] {
  return (trader.holdings_public ?? trader.portfolio.public)
    ? (trader.holdings ?? [])
    : [];
}

/** A wallet score from the account's drill-down, ranked as its account. */
export function walletPlayers(
  scores: readonly SmartMoneyScore[],
  rank: number,
): Player[] {
  return scores
    .flatMap((s) =>
      s.wallet
        ? [{ ...s, wallet: s.wallet, realizedUsd: s.realizedUsd ?? "0", rank }]
        : [],
    )
    .sort((a, b) => b.sells - a.sells);
}

const STALE_PNL_MS = 15 * 60_000;
/**
 * When a row's figure is more than 15 minutes older than the page, the time it
 * was computed ("14:05 UTC", with the day when it is not the page's day).
 */
export function pnlAsOf(asOfMs: number | undefined, clockMs: number) {
  if (asOfMs === undefined || clockMs - asOfMs <= STALE_PNL_MS) return null;
  const at = new Date(asOfMs).toISOString();
  const time = at.slice(11, 16) + " UTC";
  return at.slice(0, 10) === new Date(clockMs).toISOString().slice(0, 10)
    ? time
    : new Date(asOfMs).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }) +
        ", " +
        time;
}

export const nameOf = (p: Player, suiName?: string | null, compact = false) =>
  p.callsign
    ? "@" + p.callsign
    : (suiName ??
      (compact ? shortAddress(p.wallet, 4, 3) : shortAddress(p.wallet)));
export function money(value: string | null, signed = true) {
  if (value == null) return "—";
  const text = readablePrice(value.replace(/^-/, ""));
  const exactCents = /^\d[\d,]*(\.\d)?$/.test(text)
    ? text + (text.includes(".") ? "0" : ".00")
    : text;
  return (
    (value.startsWith("-") ? "−" : signed && Number(value) > 0 ? "+" : "") +
    "$" +
    exactCents
  );
}
export function compactPnl(value: string | null, signed = true) {
  if (value == null) return "—";
  const amount = new Decimal(value).abs();
  if (amount.isZero() || (amount.lt(1000) && amount.gte("0.01")))
    return money(value, signed);
  const sign = value.startsWith("-") ? "−" : signed ? "+" : "";
  return sign + readableUsd(amount.toFixed());
}
export function sales(trades: SmartMoneyFill[], outcome: "wins" | "losses") {
  const dir = outcome === "wins" ? 1 : -1;
  return trades
    .filter(
      (t) =>
        t.side === "sell" &&
        t.profitUsd != null &&
        Number(t.profitUsd) * dir > 0,
    )
    .sort((a, b) => dir * new Decimal(b.profitUsd!).cmp(a.profitUsd!));
}
