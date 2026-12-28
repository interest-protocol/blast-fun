import { callSocialApi } from "#web/components/social/social-api.ts";
import {
  portfolioCoinPageRowSchema,
  portfolioCoinPageSchema,
  socialPortfolioReadPath,
  socialPortfolioSchema,
  PORTFOLIO_BASIS_EXACT_PARAM,
  PORTFOLIO_RECEIVED_PARAM,
  SOCIAL_PORTFOLIO_COINS_PATH,
  socialPortfolioHistoryPath,
  socialPortfolioHistorySchema,
  type PortfolioCoinPage,
  type SocialPortfolio,
} from "@blast/core/web/contracts/portfolio.ts";

import { socialPortfolioPositionPath, socialPortfolioPositionSchema } from "@blast/core/modules/social/contracts/portfolio-position.ts";

import type { AccessTokenSource } from "./viewer-state-client";

export type PortfolioReadResult =
  | Readonly<{ status: "ready"; portfolio: SocialPortfolio }>
  | Readonly<{ status: "refused"; code: string; httpStatus?: number; retryAfterSeconds?: number | null; requestId?: string }>
  | Readonly<{ status: "error"; code?: string; httpStatus?: number; requestId?: string }>;

export function isCoin(value: unknown): boolean {
  const parsed = portfolioCoinPageRowSchema.safeParse(value);
  return parsed.success && parsed.data.balance !== "0";
}

export function isSocialPortfolio(value: unknown): value is SocialPortfolio {
  return socialPortfolioSchema.safeParse(value).success;
}

/**
 * `GET /api/social/me/portfolio` with the viewer's Privy access token: the
 * caller's own portfolio, never cached. No token, or a published refusal, is
 * `refused` with its code; a network failure or a malformed answer is
 * `error`.
 */
export async function fetchPortfolio(
  input: Readonly<{ getAccessToken: AccessTokenSource; summary?: boolean; wallet?: string; signal?: AbortSignal; fetch?: typeof globalThis.fetch }>,
): Promise<PortfolioReadResult> {
  const result = await callSocialApi(input, socialPortfolioReadPath(input), { method: "GET" }, socialPortfolioSchema);
  return result.status === "ok" ? { status: "ready", portfolio: result.body } : result;
}

export function isPortfolioCoinPage(value: unknown): value is PortfolioCoinPage {
  return portfolioCoinPageSchema.safeParse(value).success;
}

export async function fetchPortfolioCoins(input: Readonly<{ getAccessToken: AccessTokenSource; page: number; search: string; hideSmall?: boolean; wallet?: string; signal?: AbortSignal }>) {
  const params = new URLSearchParams({ page: String(input.page), q: input.search, hide_small: String(input.hideSmall ?? false) });
  if (input.wallet) params.set("wallet", input.wallet);
  return callSocialApi(input, `${SOCIAL_PORTFOLIO_COINS_PATH}?${params}`, { method: "GET" }, portfolioCoinPageSchema);
}

/** `GET /api/social/me/portfolio/history?range=all`: every saved day of the account's money, one value a day. */
export function fetchPortfolioHistory(input: Readonly<{ getAccessToken: AccessTokenSource; signal?: AbortSignal }>) {
  return callSocialApi(input, socialPortfolioHistoryPath("all"), { method: "GET" }, socialPortfolioHistorySchema);
}

/** `GET /api/social/me/portfolio/position?coin=`: the account's position in one coin, or one linked wallet's, on the profile's cost basis. */
export function fetchPortfolioPosition(input: Readonly<{ getAccessToken: AccessTokenSource; coinType: string; wallet?: string; signal?: AbortSignal }>) {
  const wallet = input.wallet ? `&wallet=${input.wallet}` : "";
  return callSocialApi(input, `${socialPortfolioPositionPath(input.coinType)}&${PORTFOLIO_BASIS_EXACT_PARAM}=1&${PORTFOLIO_RECEIVED_PARAM}=1${wallet}`, { method: "GET" }, socialPortfolioPositionSchema.refine((position) => position.coin_type === input.coinType));
}
