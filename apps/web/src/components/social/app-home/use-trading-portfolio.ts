"use client";

import { useQuery } from "@tanstack/react-query";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { portfolioQuery, walletIdentityQuery, walletIdentityScope } from "../queries";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";

const noToken = async () => null;

/** Use indexed holdings for the wallet that can sign. The portfolio total still includes linked wallets. */
export function useHomeTradingPortfolio(enabled = true) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const { account } = useSocialAccount();
  const { portfolio } = useShellPortfolioContext();
  const token = viewer.getAccessToken ?? noToken;
  const accountWallets = account?.wallets;
  const oneEmbedded = accountWallets?.length === 1 && accountWallets[0]?.kind === "embedded";
  const canShare = oneEmbedded && viewer.sessionIdentity !== "wallet";
  const needsScope = enabled && viewer.signedIn && !viewer.sessionPending && Boolean(accountWallets?.length) && !canShare;
  const identity = useQuery({ ...walletIdentityQuery(walletIdentityScope(viewer), token), enabled: needsScope }, client);
  const candidate = identity.isError ? null : identity.data?.address;
  const address = needsScope && accountWallets?.some((wallet) => wallet.address === candidate) ? candidate : undefined;
  const scoped = useQuery({
    ...portfolioQuery(token, undefined, true, address ?? undefined),
    enabled: Boolean(address),
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      const status = query.state.data?.wallet_sync?.status;
      if (status === "syncing") return 5_000;
      if (status === "stale") return 60_000;
      return false;
    },
  }, client);
  if (!enabled || !viewer.signedIn || viewer.sessionPending) return null;
  const holdings = canShare ? portfolio : address ? scoped.data : null;
  return holdings?.wallet_sync?.status === "ready" ? holdings : null;
}
