"use client";

import { useRouter } from "next/navigation";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { CLAIMS_PATH, profileCallsignOf, showProfileSection } from "#web/components/blast-ui/nav.ts";
import { useClaimsController } from "../claim/use-claims";
import { walletIdentityScope } from "../queries";
import { useInfiniteQuery, type InfiniteData, type UseInfiniteQueryResult } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { creatorCapsHref, creatorCapsNotice } from "#web/components/blast-ui/blocks/profile/creator-caps.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { browserMarketDependencies } from "../../launchpad/blast-infra-browser";
import { useSocialViewer } from "../SignInGate";
import { claimPathSupports } from "../claim/claims";
import { useShellClaimPath } from "../feed-ui/shell-bridge";
import { useActiveWallet } from "../use-active-wallet";
import { useCreatorInbox } from "../claim/use-creator-inbox";
import type { PendingCreatorClaim } from "#web/modules/launchpad-contract/browser-rewards.ts";
import { readAccountCreatorClaimsPage, readWalletCreatorClaimsPage, type RewardsPage } from "../launch-rewards/launch-rewards-client";

function currentClaims(query: ClaimsQuery | null) {
  return query?.data && (!query.isFetching || query.isFetchingNextPage) ? query.data.pages.flatMap(page => page.rows) : [];
}

// A background check of a known empty result should not bring the loader back.
function checkingClaims(query: ClaimsQuery) {
  return query.isFetching && !query.isFetchingNextPage && (!query.isFetchedAfterMount || (query.data?.pages.some(page => page.rows.length > 0) ?? false));
}

function unanswered(query: ClaimsQuery | null) {
  return query !== null && !query.isFetching && query.isError;
}

function assignedClaims(account: ReturnType<typeof useCreatorInbox>) {
  return account.status === "ready" ? account.assigned?.state.rows ?? [] : [];
}

type ClaimsPage = Extract<RewardsPage<PendingCreatorClaim>, { kind: "rows" }>;
type ClaimsQuery = UseInfiniteQueryResult<InfiniteData<ClaimsPage>>;

async function answered(read: Promise<RewardsPage<PendingCreatorClaim>>): Promise<ClaimsPage> {
  const page = await read;
  if (page.kind === "failed") throw new Error(page.reason);
  return page;
}

const pages = { initialPageParam: null as string | null, getNextPageParam: (last: ClaimsPage) => last.next } as const;

/** The wallet to ask for. A read that failed names none. */
function walletRead(active: boolean, identity: ReturnType<typeof useActiveWallet>) {
  return active && !identity.isError ? identity.wallet?.address : null;
}

/** The account's own read, or the rights assigned to it, did not answer. */
function accountUnread(account: ReturnType<typeof useCreatorInbox>) {
  return account.status === "failed" || (account.status === "ready" && account.assigned?.state.status === "error");
}

/** Reads the next page of every list that has one. */
function morePages(account: ReturnType<typeof useCreatorInbox>, queries: readonly (ClaimsQuery | null)[]) {
  const assigned = account.status === "ready" ? account.assigned : undefined;
  const next = [
    ...queries.flatMap(query => query?.hasNextPage ? [() => void query.fetchNextPage()] : []),
    ...(assigned?.state.next ? [assigned.more] : []),
  ];
  return {
    more: next.length ? () => { for (const read of next) read(); } : null,
    loadingMore: queries.some(query => query?.isFetchingNextPage) || !!assigned?.state.loadingMore,
  };
}

// An empty history is inconclusive while a live reminder can still arrive.
function checkingReminders(account: ReturnType<typeof useCreatorInbox>, wallet: ClaimsQuery | null, commitment: ClaimsQuery | null) {
  return account.checkingOnOpen || account.status === "loading" ||
    (account.status === "ready" && account.assigned?.state.status === "loading") ||
    (wallet !== null && checkingClaims(wallet)) || (commitment !== null && checkingClaims(commitment));
}

/** A single reminder opens the full, paginated list. Never infer ownership from a launch or linked wallet. */
export function useCreatorCapNotices(accountId: string | null, inbox: boolean) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const path = useShellClaimPath();
  const claims = useClaimsController(path);
  const supported = claimPathSupports(path, "claim_creator_caps");
  const active = supported && !!accountId && viewer.signedIn && !viewer.sessionPending;
  const identity = useActiveWallet(active);
  const wallet = walletRead(active, identity);
  const account = useCreatorInbox(accountId, active, inbox);
  const commitment = account.status === "ready" ? account.commitment : null;
  const options = {
    staleTime: inbox ? 0 : 300_000,
    refetchOnWindowFocus: true,
    retry: false,
  } as const;
  const byWallet = useInfiniteQuery({
    ...options, ...pages,
    queryKey: queryKeys.me.creatorNotices(accountId, wallet, "wallet"),
    enabled: !!wallet,
    queryFn: ({ pageParam }) => answered(readWalletCreatorClaimsPage(wallet!, pageParam, browserMarketDependencies(null))),
  }, client);
  const byAccount = useInfiniteQuery({
    ...options, ...pages,
    queryKey: queryKeys.me.creatorNotices(accountId, walletIdentityScope(viewer), "account"),
    enabled: active && !!commitment,
    queryFn: ({ pageParam }) => answered(readAccountCreatorClaimsPage(commitment!, pageParam, browserMarketDependencies(null))),
  }, client);
  const scope = JSON.stringify([accountId, walletIdentityScope(viewer), wallet]);
  if (!active || identity.isError || identity.isPending) return {
    coins: [], scope, more: null, loadingMore: false, setup: false, pending: active && identity.isPending,
    failed: active && identity.isError, retry: () => void client.refetchQueries({ queryKey: queryKeys.me.creatorNoticeRoot(), type: "active" }),
  };
  const walletQuery = wallet ? byWallet : null;
  const accountQuery = commitment ? byAccount : null;
  const rows = [...currentClaims(walletQuery), ...currentClaims(accountQuery), ...assignedClaims(account)];
  const coins = [...new Map(rows.map(row => [row.launchId, row])).values()]
    .filter(row => claims.view("creator-caps:" + row.launchId).state !== "done");
  const pending = checkingReminders(account, walletQuery, accountQuery);
  // A read that failed is never "no creator rights": the page says so and asks again.
  const failed = accountUnread(account) || [walletQuery, accountQuery].some(unanswered);
  const retry = () => {
    if (account.status === "failed") account.retry();
    if (account.status === "ready" && account.assigned?.state.status === "error") account.assigned.retry();
    for (const query of [walletQuery, accountQuery]) if (unanswered(query)) void (query!.isFetchNextPageError ? query!.fetchNextPage() : query!.refetch());
  };
  return { coins, scope, setup: !wallet, pending, failed, retry, ...morePages(account, [walletQuery, accountQuery]) };
}

/** Like vesting, this is a live entitlement, not an unread event that can outlive its claim. */
export function CreatorCapAlerts({ accountId, callsign }: Readonly<{ accountId: string; callsign: string }>) {
  const { coins, scope, setup } = useCreatorCapNotices(accountId, false);
  const router = useRouter();
  const pathname = usePublicPathname();
  const client = useAppQueryClient();
  // Revisit stale reads on navigation, without a timer or a broadcast to every trader.
  useEffect(() => {
    if (document.visibilityState === "visible") {
      void client.refetchQueries({ queryKey: queryKeys.me.creatorNoticeRoot(), type: "active", stale: true }, { cancelRefetch: false });
    }
  }, [client, pathname]);
  const toast = useToast();
  const seen = useRef(new Set<string>());
  const id = "creator-caps-ready";
  const available = coins.length > 0;
  useEffect(() => () => dismissToast(id), [scope, available]);
  useEffect(() => {
    if (!coins.length) return;
    const show = () => {
      if (document.visibilityState !== "visible") return;
      const fresh = coins.filter(coin => {
        const key = "blast:creator-caps:" + accountId + ":" + coin.launchId;
        if (seen.current.has(key)) return false;
        seen.current.add(key);
        try {
          if (localStorage.getItem(key)) return false;
          localStorage.setItem(key, "1");
        } catch { /* The mounted shell still deduplicates when storage is disabled. */ }
        return true;
      });
      const here = () => profileCallsignOf(window.location.pathname) === callsign;
      // Claims already shows them.
      if (!fresh.length || window.location.pathname === CLAIMS_PATH || (here() && window.location.hash === "#claims")) return;
      toast(creatorCapsNotice(fresh, setup), {
        id, life: 7000,
        action: { label: "View claims", onClick: () => {
          if (here()) showProfileSection("#claims", "profile-link-claims");
          else router.push(creatorCapsHref(callsign));
        } },
      });
    };
    show();
    document.addEventListener("visibilitychange", show);
    return () => document.removeEventListener("visibilitychange", show);
  }, [coins, accountId, callsign, router, setup, toast]);
  return null;
}
