"use client";

import { useRef } from "react";

import { useShellPortfolio } from "../use-shell-portfolio";
import { PORTFOLIO_LOADING, type PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import { shellPortfolioSummary } from "../use-shell-portfolio";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

import { moneyPill, type MoneyPill } from "./profile-pill";
import {
  NO_POSITION_COLUMNS,
  portfolioPositions,
  positionColumns,
  samePositionColumns,
  settledPositionColumns,
  type PositionColumns,
  type PositionRow,
} from "./profile-positions";

/**
 * The profile board's figures.
 *
 * **One read, shared.** On one's own profile this is the shell's own portfolio query — the same
 * answer the header pill and the Portfolio page use (`useShellPortfolio`, OA-38), so the profile adds
 * no request and the figure at the top of the page cannot disagree with the one in the header. On
 * someone else's it is the opt-in public read the page already makes. A second subscriber to the same
 * data is how the coin page came to make four times the requests it needed with nothing wrong on
 * screen; there is no second subscriber here.
 */
export function useProfileBoard(input: Readonly<{
  /** The viewer's own profile: take the shell's portfolio rather than reading again. */
  own: boolean;
  signedIn: boolean;
  accountId: string | null;
  getAccessToken?: Parameters<typeof useShellPortfolio>[0]["getAccessToken"];
  /** Another account's public portfolio, when this is not the viewer's profile. */
  publicPortfolio: SocialPortfolio | null;
  pnl: SocialPnl | null;
  hidden: boolean;
  /** Keys the settled column set; moving to another trader asks the question again. */
  callsign: string;
}>): Readonly<{ pill: MoneyPill; positions: readonly PositionRow[] | null; columns: PositionColumns; portfolio: SocialPortfolio | null }> {
  const { own, signedIn, accountId, getAccessToken, publicPortfolio, pnl, hidden, callsign } = input;
  const shell = useShellPortfolio({ enabled: own && signedIn, accountId: own ? accountId : null, getAccessToken });
  const portfolio = own ? shell.portfolio : publicPortfolio;
  const state: PortfolioSummaryState = own
    ? shell.state
    : publicPortfolio
      ? { status: "ready", summary: shellPortfolioSummary(publicPortfolio, new Map()) }
      : PORTFOLIO_LOADING;
  const positions = portfolioPositions(portfolio);
  const answered = positions === null ? NO_POSITION_COLUMNS : positionColumns(positions);
  const settled = useSettledColumns(callsign, answered);
  return { pill: moneyPill(state, pnl, hidden), positions, columns: settled, portfolio };
}

/**
 * The column set this reader keeps, widened but never narrowed.
 *
 * Held in a ref rather than state: it is derived from the read and changes only when the read answers
 * something new, so setting state here would schedule a render to reach the value this render already
 * has. Keyed by callsign, so one trader's answer is never carried onto the next.
 */
function useSettledColumns(callsign: string, answered: PositionColumns): PositionColumns {
  const held = useRef<{ callsign: string; columns: PositionColumns }>({ callsign, columns: NO_POSITION_COLUMNS });
  if (held.current.callsign !== callsign) held.current = { callsign, columns: NO_POSITION_COLUMNS };
  const next = settledPositionColumns(held.current.columns, answered);
  if (!samePositionColumns(held.current.columns, next)) held.current = { callsign, columns: next };
  return held.current.columns;
}
