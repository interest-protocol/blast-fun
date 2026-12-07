"use client";

import { useQuery } from "@tanstack/react-query";

import { shortAddress } from "@blast/core/web/format.ts";
import { PORTFOLIO_UNAVAILABLE } from "#web/components/blast-ui/portfolio.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useWalletSuiName } from "../account-wallets";
import { portfolioQuery, walletIdentityQuery, walletIdentityScope } from "../queries";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";

const noToken = async () => null;

function useHomeWalletIdentity(enabled: boolean) {
  const viewer = useSocialViewer();
  const { account, status } = useSocialAccount();
  const client = useAppQueryClient();
  const wallets = account?.wallets;
  const active = enabled && viewer.signedIn && !viewer.sessionPending;
  const embedded = wallets?.length === 1 && wallets[0]?.kind === "embedded" && viewer.sessionIdentity !== "wallet"
    ? wallets[0].address
    : undefined;
  const identity = useQuery({
    ...walletIdentityQuery(walletIdentityScope(viewer), viewer.getAccessToken ?? noToken),
    enabled: active && !embedded && Boolean(wallets?.length),
  }, client);
  const signer = identity.isError ? undefined : identity.data?.address;
  const verified = wallets?.find((wallet) => wallet.address === signer)?.address;
  const address = active ? embedded ?? verified : undefined;
  const walletCount = wallets?.length ?? 0;
  const identitySettled = status === "ready" && (walletCount === 0 || !identity.isPending);
  return {
    address,
    unavailable: active && !address && (status === "error" || identitySettled),
    walletCount,
    accountId: active ? account?.account_id : undefined,
    useShell: active && embedded !== undefined,
  };
}

export function useHomeWalletLabel(enabled = true) {
  const { address } = useHomeWalletIdentity(enabled);
  const name = useWalletSuiName(address);
  return homeWalletLabel(address, name);
}

export function homeWalletLabel(address: string | null | undefined, name: string | null) {
  return address ? name ?? shortAddress(address) : undefined;
}

/** Reuse the shell snapshot when it already describes exactly one signing wallet. */
export function useHomeWalletPortfolio(enabled = true) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const shell = useShellPortfolioContext();
  const token = viewer.getAccessToken ?? noToken;
  const { address, unavailable, walletCount, accountId, useShell } = useHomeWalletIdentity(enabled);
  const wallet = useShell ? undefined : address;
  const scoped = useQuery({
    ...portfolioQuery(token, undefined, true, wallet),
    enabled: Boolean(wallet),
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      const status = query.state.data?.wallet_sync?.status;
      if (status === "syncing") return 5_000;
      if (status === "stale") return 60_000;
      return false;
    },
  }, client);
  const failed = unavailable || (Boolean(wallet) && scoped.isError && !scoped.data);
  return {
    accountId,
    address,
    wallet,
    walletCount,
    portfolio: useShell ? shell.portfolio : wallet ? scoped.data ?? null : null,
    shellState: useShell ? shell.state : failed ? PORTFOLIO_UNAVAILABLE : null,
    summaryUpdatedAt: useShell ? client.getQueryState(queryKeys.me.portfolioRead())?.dataUpdatedAt : scoped.dataUpdatedAt,
    refresh: shell.refresh,
  };
}

/** Trading controls stay unavailable until the signing wallet's indexed balances are ready. */
export function useHomeTradingPortfolio(enabled = true) {
  const { portfolio } = useHomeWalletPortfolio(enabled);
  return portfolio?.wallet_sync?.status === "ready" ? portfolio : null;
}
