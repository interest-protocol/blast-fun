// What a page needs of `portfolio.ts` without building its checks: names, paths, limits and plain figures.

/**
 * The owner-only portfolio: `GET /api/social/me/portfolio` (schema
 * `schemas/portfolio-response.schema.json`).
 *
 * - Authentication required; a caller without a Blast Account is `409
 *   account_required`. There is no parameter
 *   naming an account, callsign or wallet: the wallets are the verified
 *   token's account's (`social_wallet_owners`), and query parameters are
 *   ignored except `wallet`, an optional verified wallet address, and `view=summary`,
 *   which omits coin rows and returns `coin_summary`.
 * - Every answer is `Cache-Control: private, no-store`. Without a valid token
 *   it is `401 unauthorized` with no portfolio field.
 * - Every database read (social tables and `chain_read_v1` views) runs on the
 *   primary. A database outage is `503 service_unavailable`.
 * - A part that cannot be read (its index is unavailable) is `null` and named in
 *   `unavailable`; a part is null exactly when it is listed. A value is never
 *   zero in place of an unknown one: a USD value without a price fresher
 *   than 120 s is `null` while its atoms are still shown.
 * - `coins`: every positive non-cash coin across verified linked wallets, including
 *   coins without a Blast listing, metadata or price. SUI/USDC are in `balances`.
 *   Unknown decimals stay null; amounts are exact base units. Missing/stale prices
 *   give null USD. `wallet_sync` distinguishes initial sync and stale holdings.
 * - `vesting`: presale allocations across linked wallets plus covered utility
 *   schedules receiving or created by the authenticated active wallet (the same
 *   scope as `/me/vesting`). The owner's `href` opens `/portfolio/vestings`.
 *   Public portfolios retain the paying sale's website for presale allocations.
 *   An unavailable required schedule read stays null and listed in `unavailable`.
 * - The public read (OA-10, below) answers the same body, `coins` and
 *   `vesting` included: its owner opted in, and both are chain data.
 * - Cost basis (R3-32): every position and every coin carries
 *   `CostBasisFigures` — what the account paid for the sale coin it holds,
 *   by average cost over the chain's activity log, and the P&L that answers
 *   (`portfolio/cost-basis.ts` has the rule). A position carries its sale
 *   coin's figures, so a position whose tokens were all sold reads a zero
 *   basis and no P&L.
 * - `trend` (OA-25 Q16, R3-08): the gold card's 30-day line, from the
 *   account's daily portfolio-value snapshots (`portfolio/snapshots.ts`,
 *   0097; the rule in `portfolio/trend.ts`). `points` is empty until the
 *   account has a month of them — its newest valued day today or yesterday
 *   (UTC) and the day 30 days before it valued too — and the slot is then
 *   empty, never filled with an estimate. Null (and listed) when the
 *   snapshots cannot be read. On the public read the window starts at the
 *   UTC day the portfolio became public (`portfolio_public_since`, 0097), so
 *   a newly public portfolio has no line until it has a month of public
 *   history; the owner's own read shows the whole history.
 */
export const SOCIAL_PORTFOLIO_ROUTE = "GET /api/social/me/portfolio";
export const ACTIVE_PORTFOLIO_WALLET = "active";
export const SOCIAL_PORTFOLIO_PATH = "/api/social/me/portfolio";
/** Owner reads opt into the additional row field so older strict parsers retain their response shape. */
export const PORTFOLIO_BASIS_REASON_PARAM = "basis_reason";
/** Portfolio and position reads opt into `basis_usd_exact`, for the same reason. */
export const PORTFOLIO_BASIS_EXACT_PARAM = "basis_exact";
/**
 * Portfolio and position reads opt into `received_atoms`, the part of the balance somebody sent. Without it such a
 * coin's basis stays incomplete: a reader that sets the cost against the whole balance would show a false profit.
 */
export const PORTFOLIO_RECEIVED_PARAM = "received";
/** Summary clients opt into the rolling move to preserve older clients’ strict response shape. */
export const PORTFOLIO_ROLLING_MOVE_PARAM = "move_24h";

/** The owner's read as this build asks for it, from the browser and from the page's own server render alike. */
export function socialPortfolioReadPath({ summary, wallet }: Readonly<{ summary?: boolean; wallet?: string }>): string {
  const params = new URLSearchParams();
  if (summary) {
    params.set("view", "summary");
    params.set(PORTFOLIO_ROLLING_MOVE_PARAM, "1");
  }
  if (wallet) params.set("wallet", wallet);
  params.set(PORTFOLIO_BASIS_REASON_PARAM, "1");
  params.set(PORTFOLIO_BASIS_EXACT_PARAM, "1");
  params.set(PORTFOLIO_RECEIVED_PARAM, "1");
  return `${SOCIAL_PORTFOLIO_PATH}?${params}`;
}

/** The parts a portfolio answer may be missing, in the order `unavailable` lists them. */
export const PORTFOLIO_PARTS = [
  "balances",
  "positions",
  "coins",
  "vesting",
  "totals",
  "trend",
] as const;
export type PortfolioPart = (typeof PORTFOLIO_PARTS)[number];

/** A price older than this (by its `as_of_ms`) gives no USD value. */
export const PORTFOLIO_PRICE_MAX_AGE_MS = 120_000;

/** The cash partition of indexed wallet holdings, with fixed decimals. */
export const PORTFOLIO_BALANCE_DECIMALS = { sui: 9, usdc: 6 } as const;
export type PortfolioBalanceCoin = keyof typeof PORTFOLIO_BALANCE_DECIMALS;

export const PORTFOLIO_POSITION_STATUSES = ["open", "closed", "claimable", "delivered"] as const;
/**
 * - `open`: the sale is open (lifecycle `open`, before its end);
 * - `closed`: the sale ended and is not claimable yet (an ended open sale,
 *   `funded`, or a lifecycle not known yet);
 * - `claimable`: `migrated` or `cancelled`, not claimed by every wallet;
 * - `delivered`: claimed.
 */
export type PortfolioPositionStatus = (typeof PORTFOLIO_POSITION_STATUSES)[number];

/** The gold card's window, in days (the caption's "30 days"). */
export const PORTFOLIO_TREND_DAYS = 30;

/**
 * Redesign data gap 13: the portfolio chart's ranges over the daily
 * snapshots (0097). `1w` and `1m` follow the gold card's rule for 7 and 30
 * days: shown once the newest valued day is today or yesterday (UTC) and the
 * day 7 (or 30) before it is valued too, its points the valued days between.
 * `all` is every valued day kept (`PORTFOLIO_HISTORY_MAX_DAYS`), shown once
 * there are two and the newest is today or yesterday; its change runs from
 * the oldest. A skipped day is a gap, never filled. `1D` is not a range: one
 * snapshot is taken per day (the line is never today's holdings at old
 * prices), so a day's move is the live portfolio's `today`.
 *
 * - `GET /api/social/me/portfolio/history?range=`: the owner's whole history.
 *   Account required, `private, no-store`.
 * - `GET /api/social/profiles/{callsign}/portfolio/history?range=`: a public
 *   portfolio's, only the days since it became public, refused as
 *   `portfolio_private` otherwise, as `/portfolio` is.
 */
export const PORTFOLIO_HISTORY_RANGES = ["1w", "1m", "all"] as const;
export type PortfolioHistoryRange = (typeof PORTFOLIO_HISTORY_RANGES)[number];
export const PORTFOLIO_HISTORY_DAYS: Readonly<
  Record<Exclude<PortfolioHistoryRange, "all">, number>
> = Object.freeze({ "1w": 7, "1m": PORTFOLIO_TREND_DAYS });
/** The snapshots' retention (0097's worker step): `all` reads no further back. */
export const PORTFOLIO_HISTORY_MAX_DAYS = 400;
export const SOCIAL_PORTFOLIO_HISTORY_ROUTE = "GET /api/social/me/portfolio/history";
export const SOCIAL_PORTFOLIO_HISTORY_PATH = "/api/social/me/portfolio/history";
export const SOCIAL_PUBLIC_PORTFOLIO_HISTORY_ROUTE =
  "GET /api/social/profiles/{callsign}/portfolio/history";

/** `GET …/portfolio/history` for a range: the owner's, or with `callsign` a public portfolio's. */
export function socialPortfolioHistoryPath(
  range: PortfolioHistoryRange,
  callsign?: string,
): string {
  const base =
    callsign === undefined
      ? SOCIAL_PORTFOLIO_HISTORY_PATH
      : `/api/social/profiles/${encodeURIComponent(callsign)}/portfolio/history`;
  return `${base}?range=${range}`;
}

export const PORTFOLIO_COINS_PAGE_SIZE = 20;
export const SOCIAL_PORTFOLIO_COINS_PATH = "/api/social/me/portfolio/coins";

/**
 * Another account's portfolio, by its owner's choice (owner decision OA-10):
 * `GET /api/social/profiles/{callsign}/portfolio`, the same body as
 * `/me/portfolio` (`SocialPortfolio`, schema `portfolio-response`).
 *
 * - No authentication (the Authorization header is never read), bucket
 *   `social_read_portfolio` (IP), read on the replica. A 200 is shared at the edge for
 *   10 s and never served stale (`public, s-maxage=10`, OA-30, amending
 *   R3-32-AC-7, cost basis included), so a portfolio its owner makes private
 *   may be served from a shared cache for up to 10 s. Errors are `no-store`.
 * - Answered only while the owner's "Public portfolio" setting is on and the
 *   account is public; otherwise `403 portfolio_private`.
 * - `trend` shows only the days since the portfolio last became public (the
 *   owner's answer of 2026-10-06): turning it off, or the account going
 *   private, and opting in again starts a new public history. A callsign no Blast
 *   Account holds is `404 not_found`; a malformed one is `400
 *   invalid_parameter`. The answer names no wallet address.
 */
export const SOCIAL_PUBLIC_PORTFOLIO_ROUTE = "GET /api/social/profiles/{callsign}/portfolio";

/** `GET` path of another account's public portfolio. */
export function socialPublicPortfolioPath(callsign: string): string {
  return `/api/social/profiles/${encodeURIComponent(callsign)}/portfolio`;
}
