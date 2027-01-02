import { pollInterval } from "#web/lib/query/polling.ts";
import type { ErrorDiagnostic } from "#web/lib/errors.ts";
import { queryOptions } from "@tanstack/react-query";
import { PUBLIC_STALE_MS, VIEWER_STALE_MS, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { fetchMePresales, fetchMutuals, fetchProfileCalls, fetchProfileEdit, fetchPublicPortfolio } from "./profile-client";
import { fetchPnl, fetchPortfolioPnl, fetchPublicPnl, fetchWalletPnl } from "./pnl-client";
import type { AccessTokenSource } from "../social-fetch";

/** `GET /api/social/profiles/{callsign}/calls` (public). */
export function profileCallsQuery(callsign: string) {
  return queryOptions({
    queryKey: queryKeys.profiles.read(callsign, "calls"),
    queryFn: async () => unwrapPublic(await fetchProfileCalls(callsign)),
    staleTime: PUBLIC_STALE_MS,
  });
}

/** `GET /api/social/profiles/{callsign}/portfolio` (public, only while its owner opened it). */
export function publicPortfolioQuery(callsign: string) {
  return queryOptions({
    queryKey: queryKeys.profiles.read(callsign, "portfolio"),
    queryFn: async () => unwrapPublic(await fetchPublicPortfolio(callsign)),
    staleTime: PUBLIC_STALE_MS,
  });
}

/** Stable across link ordering, distinct after any wallet is added or removed. */
export function linkedWalletScope(wallets: readonly { readonly address: string }[] | undefined) {
  return wallets?.map(wallet => wallet.address).sort().join(",") ?? "";
}

export function portfolioPnlQuery(getAccessToken: AccessTokenSource, scope: string) {
  return queryOptions({
    queryKey: queryKeys.me.portfolioPnl(scope),
    queryFn: async ({ signal }) => unwrapApiResult(await fetchPortfolioPnl({ getAccessToken, signal })),
    staleTime: VIEWER_STALE_MS,
    refetchInterval: (query) => pollInterval(60_000, query),
  });
}

export function walletPnlQuery(getAccessToken: AccessTokenSource, address: string) {
  return queryOptions({
    queryKey: queryKeys.me.pnl(address),
    queryFn: async ({ signal }) => unwrapApiResult(await fetchWalletPnl({ getAccessToken, signal }, address)),
    staleTime: VIEWER_STALE_MS,
    refetchInterval: (query) => pollInterval(60_000, query),
  });
}

export function profilePnlQuery(getAccessToken: AccessTokenSource, callsign: string, own: boolean) {
  return queryOptions({
    queryKey: own ? queryKeys.me.pnl() : queryKeys.profiles.read(callsign, "pnl"),
    queryFn: async ({ signal }) => unwrapApiResult(await (own ? fetchPnl({ getAccessToken, signal }) : fetchPublicPnl(callsign, signal))),
    staleTime: own ? VIEWER_STALE_MS : PUBLIC_STALE_MS,
    refetchInterval: (query) => pollInterval(60_000, query),
  });
}

function unwrapPublic<Body>(result: (Readonly<{ status: "ok"; body: Body }> | Readonly<{ status: "refused"; code: string }> | Readonly<{ status: "error" }>) & ErrorDiagnostic): Body {
  return unwrapApiResult(result.status === "refused" ? { ...result, retryAfterSeconds: result.retryAfterSeconds ?? null } : result);
}

/** `GET /api/social/me/presales`: the viewer's positions, holdings and vesting. */
export function mePresalesQuery(getAccessToken: AccessTokenSource, positionsOnly = false, wallet?: string) {
  return mePresalesOptions(getAccessToken, positionsOnly, queryKeys.me.presales(positionsOnly, wallet), wallet);
}

/** Keep workspace identity isolation separate from the legacy key's typed callers. */
export function workspaceMePresalesQuery(getAccessToken: AccessTokenSource, positionsOnly: boolean, workspaceScope: string) {
  return mePresalesOptions(getAccessToken, positionsOnly, [...queryKeys.me.presales(positionsOnly), "workspace", workspaceScope] as const);
}

function mePresalesOptions<Key extends readonly unknown[]>(getAccessToken: AccessTokenSource, positionsOnly: boolean, queryKey: Key, wallet?: string) {
  return queryOptions({
    queryKey,
    queryFn: async ({ signal }) => unwrapApiResult(await fetchMePresales({ getAccessToken, signal }, positionsOnly, wallet)),
    staleTime: VIEWER_STALE_MS,
    refetchInterval: (query) => {
      const now = Date.now();
      const active = query.state.data?.vestings.filter((vesting) => vesting.end_ms > now || (Number(vesting.claimable) === 0 && Number(vesting.claimed) < Number(vesting.total))) ?? [];
      if (active.length === 0) return false;
      const nextCliff = Math.min(...active.filter((vesting) => vesting.cliff_end_ms > now).map((vesting) => vesting.cliff_end_ms - now));
      return Math.max(1_000, Math.min(pollInterval(30_000, query), nextCliff));
    },
  });
}

/** `GET /api/social/me/profile`: the profile editor's read. */
export function profileEditQuery(getAccessToken: AccessTokenSource) {
  return queryOptions({
    queryKey: queryKeys.me.profileEdit(),
    queryFn: async () => unwrapApiResult(await fetchProfileEdit({ getAccessToken })),
    staleTime: VIEWER_STALE_MS,
  });
}

/** `GET /api/social/profiles/{callsign}/mutuals` (signed in). */
export function mutualsQuery(getAccessToken: AccessTokenSource, callsign: string) {
  return queryOptions({
    queryKey: queryKeys.me.mutuals(callsign),
    queryFn: async () => unwrapApiResult(await fetchMutuals({ getAccessToken }, callsign)),
    staleTime: VIEWER_STALE_MS,
  });
}
