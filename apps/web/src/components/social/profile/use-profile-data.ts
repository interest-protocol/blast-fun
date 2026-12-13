"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { loadableOf, useSeededQuery, type Loadable } from "#web/lib/query/seed.ts";
import type { SocialMePresales, SocialProfileCalls, SocialProfileMutuals } from "@blast/core/web/contracts/profile-page.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";

import { mePresalesQuery, mutualsQuery, profileCallsQuery, portfolioPnlQuery, profilePnlQuery, publicPortfolioQuery, walletPnlQuery } from "../queries";
import { useSocialAccount } from "../use-social-account";
import { useSocialViewer } from "../SignInGate";

/**
 * The profile page's client data, as shared queries (OA-38). The page and its
 * right column (a separate parallel route) both read a profile's calls: the
 * server hands both the same first read, which seeds the query, and a browser
 * read is one request per callsign whoever asks. Viewer reads (portfolio,
 * mutuals, own presales) run only in the browser after hydration, with the
 * viewer's credentials, and are never part of the server HTML (which is the
 * same for every reader).
 */

export type { Loadable };
export { useHydrated };

/** Wait for session restoration before choosing the owner or visitor layout. */
export function useProfileOwnership(callsign: string): Readonly<{ own: boolean; pending: boolean }> {
  const hydrated = useHydrated();
  const viewer = useSocialViewer();
  return {
    own: hydrated && viewer.signedIn && viewer.callsign !== null && viewer.callsign === callsign,
    pending: viewer.sessionPending === true || (!hydrated && viewer.signedIn),
  };
}

/** Whether the signed-in viewer is this profile's owner (browser only). */
export function useIsOwnProfile(callsign: string): boolean {
  return useProfileOwnership(callsign).own;
}

/** A profile's calls: the server's first read, or one shared browser read when the server's failed; `retry` reads again. */
export function useProfileCalls(callsign: string, initial: SocialProfileCalls | null): Loadable<SocialProfileCalls> & Readonly<{ retry: () => void }> {
  const client = useAppQueryClient();
  const [seededAt] = useState(() => Date.now());
  const query = useSeededQuery(profileCallsQuery(callsign), initial, seededAt, client);
  const { refetch } = query;
  const retry = useCallback(() => void refetch(), [refetch]);
  return { ...loadableOf(query, true), retry };
}

const noToken = async () => null;

/** An absent signer never falls back to the combined account response. */
export function useWalletPnl(address?: string): Loadable<SocialPnl> & Readonly<{ retry: () => void }> {
  const viewer = useSocialViewer();
  const enabled = useHydrated() && Boolean(address);
  const query = useQuery({ ...walletPnlQuery(viewer.getAccessToken ?? noToken, address ?? ""), enabled }, useAppQueryClient());
  const retry = () => { if (enabled) void query.refetch(); };
  return { ...loadableOf(query, enabled), retry };
}

/** The account record may reuse the selected wallet only when it is the entire linked set. */
export function useAccountRecord(address: string | undefined, wallet: ReturnType<typeof useWalletPnl>): ReturnType<typeof useWalletPnl> {
  const { account, status } = useSocialAccount();
  const viewer = useSocialViewer();
  const linked = account?.wallets ?? [];
  const single = linked.length === 1 && linked[0]?.address === address;
  const enabled = useHydrated() && !single && viewer.signedIn && !viewer.sessionPending && status === "ready" && linked.length > 0;
  const scope = linked.map(item => item.address).sort().join(",");
  const query = useQuery({ ...portfolioPnlQuery(viewer.getAccessToken ?? noToken, scope), enabled }, useAppQueryClient());
  if (!enabled) return wallet;
  return { ...loadableOf(query, true), retry: () => void query.refetch() };
}

export function usePublicPnl(callsign: string, isPublic: boolean): Loadable<SocialPnl> & Readonly<{ retry: () => void }> {
  const enabled = useHydrated() && isPublic;
  const query = useQuery({ ...profilePnlQuery(noToken, callsign, false), enabled }, useAppQueryClient());
  const retry = () => { if (enabled) void query.refetch(); };
  return { ...loadableOf(query, enabled), retry };
}

/** Anonymous reads stay separate from the owner's authenticated queries. */
export function usePublicPortfolio(callsign: string, isPublic: boolean) {
  const enabled = useHydrated() && isPublic;
  const query = useQuery({ ...publicPortfolioQuery(callsign), enabled, refetchInterval: 60_000 }, useAppQueryClient());
  const retry = () => { if (enabled) void query.refetch(); };
  return { ...loadableOf<SocialPortfolio>(query, enabled), retry };
}

/** "Followed by …": only for a signed-in viewer on someone else's profile. */
export function useMutuals(callsign: string, own: boolean): Loadable<SocialProfileMutuals> {
  const viewer = useSocialViewer();
  const hydrated = useHydrated();
  const enabled = hydrated && viewer.signedIn && viewer.callsign !== null && !own;
  const query = useQuery({ ...mutualsQuery(viewer.getAccessToken ?? noToken, callsign), enabled }, useAppQueryClient());
  return loadableOf(query, enabled);
}

/** The viewer's created presales, positions and watchlist; shared by Profile, Portfolio, the right column and Blast mode. */
export function useMePresales(enabledForPage = true, positionsOnly = false): Loadable<SocialMePresales> & Readonly<{ retry: () => void }> {
  const viewer = useSocialViewer();
  const hydrated = useHydrated();
  const enabled = enabledForPage && hydrated && viewer.signedIn && viewer.callsign !== null;
  const query = useQuery({ ...mePresalesQuery(viewer.getAccessToken ?? noToken, positionsOnly), enabled }, useAppQueryClient());
  const { refetch } = query;
  const retry = useCallback(() => void refetch(), [refetch]);
  return { ...loadableOf(query, enabled), retry };
}

/** The privacy eye's state (per device). */
export function useAmountsHidden(): boolean {
  return useShellPrefs().amountsHidden;
}
