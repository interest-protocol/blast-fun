/* The page's total: the wallet, and what waits inside its orders. */
import { headerDollars } from "#web/components/blast-ui/header-figures.ts";
import { portfolioValue } from "#web/components/blast-ui/portfolio.ts";

import type { usePortfolio } from "../app-home/portfolio";
import type { Sum } from "./board-model.ts";

export type OrderSums = Readonly<{ inOrders: (Sum & Readonly<{ old: boolean }>) | null; ending: boolean; limitsLocked: boolean; ordersPending: boolean; ordersFailed: boolean }>;

/** The wallet and what waits inside its orders, and what the wallet moved today, in dollars and as a percent of all of it. */
export function everything(state: ReturnType<typeof usePortfolio>["state"], inside: number) {
  const summary = state.status === "ready" ? state.summary : null;
  const wallet = summary && portfolioValue(summary);
  if (wallet === null) return { total: null, move: null, pct: null };
  const pct = summary?.outdated ? undefined : summary?.today?.pct;
  const move = pct === undefined || !Number.isFinite(pct) ? null : wallet - wallet / (1 + pct / 100);
  const before = wallet + inside - (move ?? 0);
  return { total: headerDollars(wallet + inside), move: move === null ? null : (move < 0 ? "" : "+") + headerDollars(move), pct: move === null || before <= 0 ? null : move / before * 100 };
}

/** Orders on their way in or out or that could not be read, and limits the wallet has not shown yet, hold money the total does not know of. */
export const isMissing = ({ inOrders, ending, limitsLocked, ordersPending, ordersFailed }: OrderSums) => ending || limitsLocked || ordersPending || ordersFailed || !!inOrders?.more;
/** What stands in orders. A list that could not be read again is an old one: an order that ended since is back in the wallet, and would count twice. */
export const insideOf = ({ inOrders, ordersFailed }: OrderSums) => ordersFailed ? null : inOrders;

