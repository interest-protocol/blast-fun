"use client";

import { usePathname, useRouter } from "next/navigation";
import { dismissToast } from "#web/components/blast-ui/toast-actions.ts";
import { profileCallsignOf, showProfileSection } from "#web/components/blast-ui/nav.ts";
import { useClaimsController } from "../claim/use-claims";
import { walletIdentityScope } from "../queries";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { creatorCapsHref, creatorCapsNotice } from "#web/components/blast-ui/blocks/profile/CreatorCaps.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { browserMarketDependencies } from "../../launchpad/blast-infra-browser";
import { useSocialViewer } from "../SignInGate";
import { claimPathSupports } from "../claim/claims";
import { useShellClaimPath } from "../feed-ui/shell-bridge";
import { useActiveWallet } from "../use-active-wallet";
import { useCreatorInbox } from "../claim/use-creator-inbox";
import { readAccountCreatorClaimsPage, readWalletCreatorClaimsPage } from "../launch-rewards/launch-rewards-client";

/** A single reminder opens the full, paginated list. Never infer ownership from a launch or linked wallet. */
export function useCreatorCapNotices(accountId: string | null, inbox: boolean) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const path = useShellClaimPath();
  const claims = useClaimsController(path);
  const supported = claimPathSupports(path, "claim_creator_caps");
  const active = supported && !!accountId && viewer.signedIn && !viewer.sessionPending;
  const identity = useActiveWallet(active);
  const wallet = active && !identity.isError ? identity.wallet?.address : null;
  const account = useCreatorInbox(accountId, active, inbox);
  const commitment = account.status === "ready" ? account.commitment : null;
  const options = {
    staleTime: inbox ? 0 : 300_000,
    refetchOnWindowFocus: true,
    retry: false,
  } as const;
  const byWallet = useQuery({
    ...options,
    queryKey: queryKeys.me.creatorNotices(accountId, wallet, "wallet"),
    enabled: !!wallet,
    queryFn: () => readWalletCreatorClaimsPage(wallet!, null, browserMarketDependencies(null)),
  }, client);
  const byAccount = useQuery({
    ...options,
    queryKey: queryKeys.me.creatorNotices(accountId, walletIdentityScope(viewer), "account"),
    enabled: active && !!commitment,
    queryFn: () => readAccountCreatorClaimsPage(commitment!, null, browserMarketDependencies(null)),
  }, client);
  const scope = JSON.stringify([accountId, walletIdentityScope(viewer), wallet]);
  if (!active || identity.isError || identity.isPending) return { coins: [], scope, setup: false };
  const rows = [...(wallet ? [byWallet] : []), ...(commitment ? [byAccount] : [])].flatMap(query =>
    query.isSuccess && !query.isFetching && query.data.kind === "rows" ? query.data.rows : []);
  const assigned = account.status === "ready" ? account.assigned?.state.rows ?? [] : [];
  const coins = [...new Map([...rows, ...assigned].map(row => [row.launchId, row])).values()]
    .filter(row => claims.view("creator-caps:" + row.launchId).state !== "done");
  return { coins, scope, setup: !wallet };
}

/** Like vesting, this is a live entitlement, not an unread event that can outlive its claim. */
export function CreatorCapAlerts({ accountId, callsign }: Readonly<{ accountId: string; callsign: string }>) {
  const { coins, scope, setup } = useCreatorCapNotices(accountId, false);
  const router = useRouter();
  const pathname = usePathname();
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
      if (!fresh.length || (here() && window.location.hash === "#claims")) return;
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
