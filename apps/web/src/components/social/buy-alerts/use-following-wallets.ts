"use client";

import { useQuery } from "@tanstack/react-query";

import { SOCIAL_FOLLOWING_WALLETS_PATH, socialFollowingWalletsSchema } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { callSocialApi, type TokenSource } from "../social-api";
import { FOLLOWING_WALLETS_STALE_MS } from "./tape-name-pacing.ts";

export type FollowingAccount = Readonly<{ accountId: string; getAccessToken: TokenSource }>;

/**
 * The people `account` follows and their wallets: one read per tab, shared by the tape's names and the chart's
 * Following marks. Off, with no read, while the device's "Show trader names" switch is off.
 *
 * `wallets` is every followed wallet the naming rule names now; `people`, who is behind each, comes only from servers
 * that send it. Both are undefined once the read has given up: React Query keeps the last answer through an error, and an outage
 * would otherwise keep naming someone who has gone private since. `isError` is already past its retries, so a blip
 * does not blank anyone.
 */
export function useFollowingWallets(account: FollowingAccount | null) {
  const { buyAlerts } = useDevicePrefs();
  const getAccessToken = account?.getAccessToken;
  const read = useQuery({
    queryKey: queryKeys.me.followingWallets(account?.accountId),
    queryFn: async ({ signal }) => {
      const result = await callSocialApi({ getAccessToken: getAccessToken!, signal }, SOCIAL_FOLLOWING_WALLETS_PATH, { method: "GET" }, socialFollowingWalletsSchema);
      if (result.status !== "ok") throw new Error(result.code ?? "following_wallets_unavailable");
      return result.body;
    },
    enabled: buyAlerts && getAccessToken !== undefined,
    staleTime: FOLLOWING_WALLETS_STALE_MS,
    // Another tab or device may follow or unfollow; this tab catches up within the same window.
    refetchInterval: FOLLOWING_WALLETS_STALE_MS,
    refetchOnWindowFocus: false,
  }, useAppQueryClient());
  const following = buyAlerts && !read.isError ? read.data : undefined;
  return { wallets: following?.wallets, people: following?.people, waits: read.isLoading, dataUpdatedAt: read.dataUpdatedAt };
}
