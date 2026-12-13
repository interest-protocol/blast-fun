import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { balanceFigures } from "#web/components/social/app-home/desktop/desktop-home-model.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";

/**
 * The profile's money pill (Jose, 2026-11-28): the figure a trader came to see.
 *
 * Three figures, each from a read that already exists:
 *
 * - **What it is worth now** and **today's move**, from `balanceFigures` — the same function the
 *   shell's own portfolio pill derives its figures from, so the number at the top of a profile and
 *   the number in the header cannot disagree. It also honours the privacy eye for us.
 * - **Lifetime P&L**, from `GET /api/social/me/pnl` (or the opt-in public twin). That read is every
 *   linked wallet's indexed trades of Blast coins across every venue, presale and bonding-curve
 *   origins and closed positions included — which is what "PnL means every Blast trade" asks for, and
 *   why the pill does not try to add it up from the positions on screen.
 *
 * A figure the reads cannot answer is **absent**, not zero. `total_usd` null with holdings present
 * means a price went stale, and a `$0.00` there would tell someone their wallet emptied.
 */
export type PillMove = Readonly<{ text: string; dir: "up" | "down" | "flat" }>;

export type MoneyPill = Readonly<{
  /** What it is worth now, as the shell's pill writes it; null until the read lands. */
  total: string | null;
  /** Today's move in percent, and in dollars where it shows a cent or more. */
  today: PillMove | null;
  todayUsd: string | null;
  /** Every Blast trade, since each coin's launch; null when the history is incomplete. */
  lifetime: PillMove | null;
  /** Every balance read and nothing worth anything: the pill says so rather than showing a lonely $0.00. */
  empty: boolean;
}>;

export const PILL_PENDING: MoneyPill = Object.freeze({ total: null, today: null, todayUsd: null, lifetime: null, empty: false });

/**
 * Lifetime P&L as the pill shows it: the dollars, signed, with its direction.
 *
 * `history_complete` is honoured rather than ignored. A total worked out from a cut-short ledger is a
 * number the page would be stating as this trader's lifetime result, and it is the one figure on the
 * page somebody would screenshot. Incomplete means absent.
 *
 * A loss shows in full and in red: `readableUsd` keeps the magnitude and `dir` carries the colour.
 */
export function lifetimeMove(pnl: SocialPnl | null, hidden: boolean): PillMove | null {
  if (pnl === null || !pnl.history_complete) return null;
  const total = pnl.totals.total_usd;
  if (total === null) return null;
  if (hidden) return { text: HIDDEN_AMOUNT, dir: "flat" };
  const value = Number(total);
  if (!Number.isFinite(value)) return null;
  // Under half a cent either way is not a direction anyone should read a colour from.
  if (Math.abs(value) < 0.005) return { text: readableUsd("0"), dir: "flat" };
  const dir = value > 0 ? "up" : "down";
  const sign = dir === "up" ? "+" : "−";
  return { text: `${sign}${readableUsd(String(Math.abs(value)))}`, dir };
}

/** The pill's figures from the portfolio state the shell already holds and the P&L read. */
export function moneyPill(state: PortfolioSummaryState, pnl: SocialPnl | null, hidden: boolean): MoneyPill {
  const figures = balanceFigures(state, hidden);
  const lifetime = lifetimeMove(pnl, hidden);
  if (figures === null) return { ...PILL_PENDING, lifetime };
  return {
    total: figures.total,
    today: figures.today === null ? null : { text: figures.today.amount, dir: figures.today.dir },
    todayUsd: figures.todayUsd,
    lifetime,
    empty: figures.empty,
  };
}
