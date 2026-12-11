"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { SOCIAL_FOLLOWING_WALLETS_PATH, socialFollowingWalletsSchema } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useViewerStateStore } from "../ViewerState";
import { callSocialApi, type TokenSource } from "../social-api";
import { forgetFollowedPeople, forgetFollowedPerson, setFollowedPeople } from "./followed-people";

/** The followed people are read once and stay fresh this long; a follow or unfollow here reads them again. */
export const FOLLOWING_WALLETS_STALE_MS = 10 * 60_000;

/**
 * The shell's followed-people host, mounted once for a signed-in viewer with an account. It draws
 * nothing: it keeps this tab's record of who the viewer follows, so their trades carry their name and
 * face on the live tape instead of a short wallet address (`followed-people.ts`). One read per window,
 * not one per trade, and nothing per viewer runs on the server when a trade lands.
 *
 * Off when the device's "Show who you follow by name" switch is off, and then nobody is named.
 */
export function FollowedPeople({ accountId, getAccessToken }: Readonly<{
  accountId: string;
  getAccessToken: TokenSource;
}>) {
  const { buyAlerts } = useDevicePrefs();
  const client = useAppQueryClient();
  const viewer = useViewerStateStore();
  const read = useQuery({
    queryKey: queryKeys.me.followingWallets(accountId),
    queryFn: async ({ signal }) => {
      const result = await callSocialApi({ getAccessToken, signal }, SOCIAL_FOLLOWING_WALLETS_PATH, { method: "GET" }, socialFollowingWalletsSchema);
      if (result.status !== "ok") throw new Error(result.code ?? "following_wallets_unavailable");
      return result.body;
    },
    enabled: buyAlerts,
    staleTime: FOLLOWING_WALLETS_STALE_MS,
    // Another tab or device may follow or unfollow; this tab catches up within the same window.
    refetchInterval: FOLLOWING_WALLETS_STALE_MS,
    refetchOnWindowFocus: false,
  }, client);

  const people = buyAlerts ? read.data?.people : undefined;
  // `dataUpdatedAt` as well as the people themselves: an unfollow drops a name below (and so does a
  // failed refresh), and the next answer may be the very array we already had, which React Query hands
  // back by the same reference. Every landed read reconciles; an answer that changes nothing is a no-op.
  useEffect(() => {
    if (people) setFollowedPeople(people);
    else forgetFollowedPeople();
  }, [people, read.dataUpdatedAt]);
  // An unfollow here takes the name off the tape at once; the invalidated read then confirms it.
  useEffect(() => viewer?.subscribeFollowWrites((target, following) => {
    if (!following && target.kind === "account") forgetFollowedPerson(target.callsign);
  }), [viewer]);
  // Signing out, switching account, or turning the switch off: the next viewer follows their own people.
  useEffect(() => forgetFollowedPeople, [accountId, buyAlerts]);

  return null;
}
