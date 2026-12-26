import { useQuery } from "@tanstack/react-query";

import { SOCIAL_FOLLOWING_WALLETS_PATH, socialFollowingWalletsSchema } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { callSocialApi, type TokenSource } from "../social-api";
import { FOLLOWING_WALLETS_STALE_MS } from "./tape-name-pacing.ts";

/**
 * The people an account follows, each by the wallet the naming rule gives them. One read for the whole tab: the tape's
 * names and the chart's marks share its answer.
 */
export function useFollowingWallets(accountId: string | null, getAccessToken: TokenSource | undefined, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.me.followingWallets(accountId ?? undefined),
    queryFn: async ({ signal }) => {
      const result = await callSocialApi({ getAccessToken: getAccessToken!, signal }, SOCIAL_FOLLOWING_WALLETS_PATH, { method: "GET" }, socialFollowingWalletsSchema);
      if (result.status !== "ok") throw new Error(result.code ?? "following_wallets_unavailable");
      return result.body;
    },
    enabled: enabled && getAccessToken !== undefined,
    staleTime: FOLLOWING_WALLETS_STALE_MS,
    // Another tab or device may follow or unfollow; this tab catches up within the same window.
    refetchInterval: FOLLOWING_WALLETS_STALE_MS,
    refetchOnWindowFocus: false,
  }, useAppQueryClient());
}
