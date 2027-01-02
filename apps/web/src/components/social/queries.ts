import { soundChangeMark } from "#web/components/blast-feel/feel-sound-pref.ts";
import { queryOptions } from "@tanstack/react-query";
import { VIEWER_STALE_MS, keptThroughOutage, retryOnce, unwrapApiResult } from "#web/lib/query/client.ts";
import { readPastOwnChange } from "#web/lib/query/invalidate.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import type { SocialSettingsResponse } from "@blast/core/web/contracts/settings.ts";
import { fetchCreatorCommitment } from "./claim/creator-caps-client";
import { fetchWallet, fetchWalletIdentity } from "./coins/coins-client";
import { fetchUnreadCount } from "./notifications/notifications-client";
import { fetchPortfolio, fetchPortfolioCoins, fetchPortfolioPosition } from "./portfolio-client";
import { fetchSettings } from "./settings/settings-client";
import type { AccessTokenSource } from "./social-fetch";
import { fetchWatchlistKeys, fetchWatchlistPage } from "./watchlist/watchlist-client";

/**
 * Every social server read as a TanStack Query option set (OA-38): the key
 * (`#web/lib/query/keys`), the read, and how long it stays fresh. Hooks and
 * stores take these, so two consumers of one read share one request and one
 * cache entry, and a mutation or a `/v1/ws` hint names the same key
 * (`#web/lib/query/invalidate`).
 *
 * The reads themselves are the existing clients': signed-in ones go through
 * `callSocialApi` / `socialRequestAuth` (OA-16, never a hand-built header),
 * public ones without credentials. A refusal or a `4xx` throws
 * `QueryRefusal` (never retried); a network failure, a `5xx` or a body that
 * does not parse throws `QueryTransientError` (retried twice with backoff).
 *
 * No read consumes the query's abort signal: a component that unmounts
 * mid-read (React's development double mount, a sheet closing) leaves the
 * read to finish into the cache, so the next consumer gets it without a
 * second request.
 */

type Token = AccessTokenSource;

/** The coin page's position: the profile's basis for one coin across the account's wallets, cached under the active `wallet`. */
export function portfolioPositionQuery(getAccessToken: Token, wallet: string, coinType: string) {
  return queryOptions({
    queryKey: queryKeys.me.portfolioPosition(wallet, coinType),
    queryFn: ({ client, queryKey, signal }) => keptThroughOutage(client, queryKey, () => readPastOwnChange(client, async () => unwrapApiResult(await fetchPortfolioPosition({ getAccessToken, coinType, signal })))),
    staleTime: VIEWER_STALE_MS,
  });
}

/* ---------------- The viewer's own reads (private, no-store) ---------------- */

/**
 * `GET /api/social/me/creator-commitment` (LP-16): the account's 32-byte creator commitment as
 * 64 hex digits, minted on its first read. It never changes, so it is read once per viewer.
 */
export function creatorCommitmentQuery(getAccessToken: Token) {
  return queryOptions({
    queryKey: queryKeys.me.creatorCommitment(),
    queryFn: async ({ signal }) => unwrapApiResult(await fetchCreatorCommitment({ getAccessToken, signal })).account_commitment,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** `GET /api/social/me/wallet`: the Blast wallet's balances. */
export function walletQuery(getAccessToken: Token, listing?: Parameters<typeof fetchWallet>[1]) {
  const params = listing ? {
    page: listing.page, q: listing.q ?? "", hide_small: listing.hide_small ?? false,
    mode: listing.mode === "withdraw" ? "withdraw" : "all",
    key: listing.key ?? "", keys: listing.keys ?? "[]",
    ...(listing.mode === "swap" && { hide_test_markets: true }),
  } : undefined;
  return queryOptions({
    queryKey: params ? queryKeys.me.walletListing(params) : queryKeys.me.wallet(),
    // An invalidated entry (own trade, wallet hint) asks for balances as they are now.
    queryFn: async ({ signal, client, queryKey }) => unwrapApiResult(await fetchWallet({ getAccessToken, signal }, params, client.getQueryState(queryKey)?.isInvalidated === true)),
    staleTime: VIEWER_STALE_MS,
  });
}

/** The current signer, independently of balances and coin metadata. */
export function walletIdentityScope(viewer: Readonly<{ sessionIdentity?: string; callsign: string | null }>) {
  return JSON.stringify([viewer.sessionIdentity, viewer.callsign]);
}

export function walletIdentityQuery(viewer: string, getAccessToken: Token) {
  return queryOptions({
    queryKey: queryKeys.me.walletIdentity(viewer),
    queryFn: ({ client, queryKey, signal }) => keptThroughOutage(client, queryKey, async () => unwrapApiResult(await fetchWalletIdentity({ getAccessToken, signal }))),
    staleTime: 5_000,
    retry: retryOnce,
  });
}

/** `GET /api/social/me/portfolio`: the Portfolio page, the gold card, the rail's Portfolio figures and Blast mode's bar. Wallet holdings come from the indexer; transaction completion invalidates the shared read. */
export const PORTFOLIO_STALE_MS = 60_000;
export function portfolioQuery(getAccessToken: Token, workspaceScope?: string, summary = true, wallet?: string) {
  const key = queryKeys.me.portfolioRead(workspaceScope, summary);
  return queryOptions({
    queryKey: wallet ? [...key, "wallet", wallet] as const : key,
    queryFn: async ({ signal }) => {
      const result = await fetchPortfolio({ getAccessToken, signal, summary, wallet });
      return unwrapApiResult(result.status === "ready" ? { status: "ok", body: result.portfolio } : result.status === "refused" ? { ...result, retryAfterSeconds: result.retryAfterSeconds ?? null } : result);
    },
    staleTime: PORTFOLIO_STALE_MS,
  });
}

/** `GET /api/social/me/watchlist/keys`: every star on the page, sales and curve coins. */
export function watchlistKeysQuery(getAccessToken: Token) {
  return queryOptions({
    queryKey: queryKeys.me.watchlist.keys(),
    queryFn: async () => unwrapApiResult(await fetchWatchlistKeys({ getAccessToken })),
    staleTime: VIEWER_STALE_MS,
  });
}

/** The right column's Following card: the first `limit` followed presales. */
export function watchlistCardQuery(getAccessToken: Token, limit: number) {
  return queryOptions({
    queryKey: queryKeys.me.watchlist.page(`card:${limit}`),
    queryFn: async ({ signal }) => unwrapApiResult(await fetchWatchlistPage({ getAccessToken, signal }, limit)),
    staleTime: VIEWER_STALE_MS,
  });
}

/** `GET /api/social/me/notifications/unread`. A focused tab reads it again once it is older than this. */
export const UNREAD_FRESH_MS = 15_000;
export function unreadQuery(getAccessToken: Token) {
  return queryOptions({
    queryKey: queryKeys.me.notifications.unread(),
    queryFn: async () => unwrapApiResult(await fetchUnreadCount({ getAccessToken })),
    staleTime: UNREAD_FRESH_MS,
  });
}

const settingsSoundReadMarks = new WeakMap<SocialSettingsResponse, number>();
const settingsFetchMarks = new WeakMap<AbortSignal, number>();

export function settingsSoundReadMark(settings: SocialSettingsResponse): number | undefined {
  return settingsSoundReadMarks.get(settings);
}

/** `GET /api/social/me/settings`. */
export function settingsQuery(getAccessToken: Token, accountId?: string, principal?: string) {
  return queryOptions({
    queryKey: queryKeys.me.settings(accountId, principal),
    queryFn: async ({ signal }) => {
      // Retries of one fetch share its signal, so they keep the first attempt's mark.
      const soundMark = settingsFetchMarks.get(signal) ?? soundChangeMark();
      settingsFetchMarks.set(signal, soundMark);
      const settings = unwrapApiResult(await fetchSettings({ getAccessToken, signal }));
      settingsSoundReadMarks.set(settings, soundMark);
      return settings;
    },
    // The response's identity carries the mark from its own read, including when a later screen reuses it.
    structuralSharing: false,
    staleTime: VIEWER_STALE_MS,
  });
}

/** Pages live below the portfolio prefix so completed trades invalidate them too. */
export function portfolioCoinsQuery(getAccessToken: Token, page: number, search: string, hideSmall = false, workspaceScope?: string, wallet?: string) {
  const key = queryKeys.me.portfolioCoins(page, search, hideSmall);
  return queryOptions({
    queryKey: wallet ? [...key, "wallet", wallet] as const : workspaceScope ? [...key, "workspace", workspaceScope] as const : key,
    queryFn: async ({ signal }) => unwrapApiResult(await fetchPortfolioCoins({ getAccessToken, page, search, hideSmall, wallet, signal })),
    staleTime: PORTFOLIO_STALE_MS,
  });
}
