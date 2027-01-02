import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { socialRewardsPath } from "@blast/core/web/contracts/rewards.ts";
import { fetchRewardsPage } from "./rewards-client";
import type { AccessTokenSource } from "../social-fetch";
import { PORTFOLIO_STALE_MS } from "../queries.ts";

/**
 * `GET /api/social/me/rewards?limit=5` (OA-45): what each coin paid and owes,
 * and the five newest payouts — the Portfolio tab, its side card and the
 * Rewards page share it. Fresh a minute, as the portfolio. Keyed by account,
 * so a switch never toasts one account's payouts as another's.
 */
export function rewardsSummaryQuery(getAccessToken: AccessTokenSource, callsign: string) {
  return queryOptions({
    queryKey: queryKeys.me.rewards.summary(callsign),
    queryFn: async () => unwrapApiResult(await fetchRewardsPage({ getAccessToken }, socialRewardsPath({ limit: 5, currentUsd: true }))),
    staleTime: PORTFOLIO_STALE_MS,
  });
}

/** One coin's payouts on the Rewards page: five, then ten more a page (the gate's "Show 10 more"). */
export function rewardsCoinQuery(getAccessToken: AccessTokenSource, presaleId: string, vaultId?: string) {
  return infiniteQueryOptions({
    queryKey: queryKeys.me.rewards.coin(presaleId),
    queryFn: async ({ pageParam }) =>
      unwrapApiResult(await fetchRewardsPage({ getAccessToken }, socialRewardsPath({ ...(vaultId ? { vault: vaultId } : { presale: presaleId }), limit: pageParam === null ? 5 : 10, cursor: pageParam }))),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    staleTime: PORTFOLIO_STALE_MS,
  });
}
