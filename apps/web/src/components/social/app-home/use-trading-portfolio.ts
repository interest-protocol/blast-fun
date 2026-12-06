"use client";

import { useQuery } from "@tanstack/react-query";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { portfolioQuery, walletIdentityQuery, walletIdentityScope } from "../queries";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";

const noToken = async () => null;

type AccountWallets = NonNullable<ReturnType<typeof useSocialAccount>["account"]>["wallets"];

function useSigningWalletAddress(viewer: ReturnType<typeof useSocialViewer>, wallets: AccountWallets | undefined, enabled: boolean) {
  const client = useAppQueryClient();
  const needsIdentity = enabled && Boolean(wallets?.length);
  const identity = useQuery({ ...walletIdentityQuery(walletIdentityScope(viewer), viewer.getAccessToken ?? noToken), enabled: needsIdentity }, client);
  if (!needsIdentity || identity.isError) return undefined;
  const candidate = identity.data?.address;
  return wallets?.some((wallet) => wallet.address === candidate) ? candidate : undefined;
}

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
  const canRead = enabled && viewer.signedIn && !viewer.sessionPending;
  const address = useSigningWalletAddress(viewer, accountWallets, canRead && !canShare);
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
  if (!canRead) return null;
  const holdings = canShare ? portfolio : address ? scoped.data : null;
  return holdings?.wallet_sync?.status === "ready" ? holdings : null;
}
