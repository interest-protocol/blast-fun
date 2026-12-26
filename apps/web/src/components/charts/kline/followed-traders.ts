"use client";

import { useQueries } from "@tanstack/react-query";
import { useContext, useMemo } from "react";
import type { TraderProfile, TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { traderProfileQuery } from "#web/components/launchpad/activity/trader-profiles.ts";
import { useFollowingWallets } from "#web/components/social/buy-alerts/use-following-wallets.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { profileAt, type PersonTrade, type SeenProfile } from "./people-bubbles.ts";

/** The people the viewer follows, each by wallet in lower case and by public name. */
export type Followed = ReadonlySet<string>;
export const NOBODY: Followed = new Set();

/** Followed wallets asked about on one chart at most, the latest to trade first: two trades each, four to a read. */
const ASKED_WALLETS = 8;

/** Who the viewer follows, from the read the tape's names already make. Empty for a visitor. */
export function useFollowedTraders(): Followed {
  const { signedIn, getAccessToken } = useSocialViewer();
  const accountId = useContext(SocialAccountContext)?.account?.account_id;
  const { people } = useFollowingWallets(signedIn && accountId && getAccessToken ? { accountId, getAccessToken } : null);
  return useMemo(() => people?.length ? new Set(people.flatMap(({ wallet, actor }) => [wallet.toLowerCase(), actor.callsign])) : NOBODY, [people]);
}

/**
 * The followed person behind a trade, once the naming rule names them for the trade's own time: following someone never
 * ties them to a trade their wallet made before it was linked.
 */
export function followedTrader(trade: PersonTrade, followed: Followed, seen: ReadonlyMap<string, SeenProfile>): TraderProfile | null {
  if (trade.anonymous) return null;
  if (trade.address === null) return followed.has(trade.profile.callsign) ? trade.profile : null;
  return followed.has(trade.address.toLowerCase()) ? profileAt(seen, trade.address, trade.timestampMs) : null;
}

/** The trades to ask about: each followed wallet's oldest, which names all its later ones, and its newest. */
export function followedAsks(trades: readonly PersonTrade[], followed: Followed, seen: ReadonlyMap<string, SeenProfile>): TraderProfileRequest[] {
  const spans = new Map<string, { oldest: number; newest: number }>();
  for (const { address, anonymous, timestampMs } of trades) {
    if (address === null || anonymous || !followed.has(address.toLowerCase())) continue;
    const span = spans.get(address);
    spans.set(address, { oldest: Math.min(span?.oldest ?? timestampMs, timestampMs), newest: Math.max(span?.newest ?? timestampMs, timestampMs) });
  }
  return [...spans].sort(([, a], [, b]) => b.newest - a.newest).slice(0, ASKED_WALLETS)
    .flatMap(([address, { oldest, newest }]) => [...new Set([oldest, newest])]
      .filter(timestampMs => !profileAt(seen, address, timestampMs))
      .map(timestampMs => ({ address, timestampMs })));
}

/** Asks who made them. The answers land where the trade list's do, so `seen` picks them up. */
export function useAskFollowed(asks: readonly TraderProfileRequest[]) {
  useQueries({ queries: asks.map(traderProfileQuery) }, useAppQueryClient());
}
