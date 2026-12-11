"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import { SOCIAL_FOLLOWING_WALLETS_PATH, socialFollowingWalletsSchema } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { activityHints, tabActivityHints } from "../home/activity-hints";
import { callSocialApi, type TokenSource } from "../social-api";
import { FOLLOWING_WALLETS_STALE_MS, FollowedBuys, followedBuyOf, readBuyAlertCard } from "./followed-buys";
import { forgetFollowedPeople, rememberFollowedPerson } from "./followed-people";

const SURFACE = "followed-buys";

/**
 * The shell's followed buy host, mounted once for a signed-in viewer with an account. It draws nothing:
 * a buy by somebody the viewer follows shows on the live tape like any other, with their name and face
 * in place of the short address (`followed-people.ts`). Off when the device's "Show who you follow by
 * name" switch is off, and while the viewer follows nobody with a named wallet (no hint subscription
 * then).
 */
export function FollowedBuyAlerts({ accountId, ownWallets, getAccessToken }: Readonly<{
  accountId: string;
  ownWallets: readonly string[];
  getAccessToken: TokenSource;
}>) {
  const { buyAlerts } = useDevicePrefs();
  const client = useAppQueryClient();
  const wallets = useQuery({
    queryKey: queryKeys.me.followingWallets(accountId),
    queryFn: async ({ signal }) => {
      const result = await callSocialApi({ getAccessToken, signal }, SOCIAL_FOLLOWING_WALLETS_PATH, { method: "GET" }, socialFollowingWalletsSchema);
      if (result.status !== "ok") throw new Error(result.code ?? "following_wallets_unavailable");
      return result.body.wallets;
    },
    enabled: buyAlerts,
    staleTime: FOLLOWING_WALLETS_STALE_MS,
    // Another tab or device may follow or unfollow; this tab catches up within the same window.
    refetchInterval: FOLLOWING_WALLETS_STALE_MS,
    refetchOnWindowFocus: false,
  }, client);
  const followed = useMemo(() => new Set(wallets.data ?? []), [wallets.data]);
  const own = useMemo(() => new Set(ownWallets), [ownWallets]);
  // The names belong to the viewer who follows those people: another account starts from nobody.
  useEffect(() => forgetFollowedPeople, [accountId]);

  useEffect(() => {
    if (!buyAlerts || followed.size === 0) return undefined;
    const hints = tabActivityHints();
    if (hints === null) return undefined;
    const buys = new FollowedBuys({
      setTimeout: (run, ms) => window.setTimeout(run, ms),
      clearTimeout: (handle) => window.clearTimeout(handle as number),
      random: Math.random,
      visible: () => document.visibilityState !== "hidden",
      readCard: (id) => readBuyAlertCard(id),
      show: rememberFollowedPerson,
    });
    const off = activityHints(SURFACE, hints, (hint) => followedBuyOf(hint, followed, own) !== null).subscribe((hint) => {
      const buy = hint && followedBuyOf(hint, followed, own);
      if (buy) buys.offer(buy);
    });
    return () => {
      off();
      buys.close();
    };
  }, [buyAlerts, followed, own]);

  return null;
}
