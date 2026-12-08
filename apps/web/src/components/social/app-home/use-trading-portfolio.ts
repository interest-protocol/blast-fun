"use client";

import { useQuery } from "@tanstack/react-query";

import { shortAddress } from "@blast/core/web/format.ts";
import { PORTFOLIO_UNAVAILABLE, type HomeWallet } from "#web/components/blast-ui/portfolio.ts";
import { recheckFailed } from "#web/lib/query/client.ts";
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
  const embedded = embeddedWalletAddress(wallets, viewer.sessionIdentity === "wallet");
  const walletCount = wallets?.length ?? 0;
  const lookUpSigner = active && !embedded && walletCount > 0;
  const identity = useQuery({
    ...walletIdentityQuery(walletIdentityScope(viewer), viewer.getAccessToken ?? noToken),
    enabled: lookUpSigner,
  }, client);
  const signer = identity.isError ? undefined : identity.data?.address;
  const verified = wallets?.find((wallet) => wallet.address === signer)?.address;
  const address = active ? embedded ?? verified : undefined;
  const pending = lookUpSigner && identity.isPending;
  return {
    address,
    pending,
    unavailable: active && !address && identityUnavailable(status, walletCount, identity.isPending),
    walletCount,
    accountId: active ? account?.account_id : undefined,
  };
}

function embeddedWalletAddress(wallets: readonly { kind: string; address: string }[] | undefined, directSession: boolean) {
  if (directSession || wallets?.length !== 1) return undefined;
  const wallet = wallets[0];
  return wallet?.kind === "embedded" ? wallet.address : undefined;
}

function identityUnavailable(status: string, walletCount: number, pending: boolean) {
  return status === "error" || (status === "ready" && (walletCount === 0 || !pending));
}

export function useHomeWallet(enabled = true) {
  return useHomeHeaderWallet(enabled).wallet;
}

export function useHomeHeaderWallet(enabled = true) {
  const { address, pending } = useHomeWalletIdentity(enabled);
  const name = useWalletSuiName(address);
  return { wallet: homeWallet(address, name), pending };
}

export function homeWallet(address: string | null | undefined, name: string | null): HomeWallet | undefined {
  return address ? { address, label: name ?? shortAddress(address) } : undefined;
}

/** Every Home snapshot is scoped at the API boundary to the verified signer. */
export function useHomeWalletPortfolio(enabled = true) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const { refresh } = useShellPortfolioContext();
  const token = viewer.getAccessToken ?? noToken;
  const { address, unavailable, walletCount, accountId } = useHomeWalletIdentity(enabled);
  const scoped = useQuery({
    ...portfolioQuery(token, undefined, true, address),
    enabled: Boolean(address),
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      if (query.state.status === "error") return recheckFailed(query);
      const status = query.state.data?.wallet_sync?.status;
      if (status === "syncing") return 5_000;
      if (status === "stale") return 60_000;
      return false;
    },
  }, client);
  const failed = unavailable || (Boolean(address) && scoped.isError && !scoped.data);
  return {
    accountId,
    address,
    walletCount,
    portfolio: address ? scoped.data ?? null : null,
    shellState: failed ? PORTFOLIO_UNAVAILABLE : null,
    summaryUpdatedAt: scoped.dataUpdatedAt,
    refresh,
  };
}

/** Trading controls stay unavailable until the signing wallet's indexed balances are ready. */
export function useHomeTradingPortfolio(enabled = true) {
  const { portfolio } = useHomeWalletPortfolio(enabled);
  return portfolio?.wallet_sync?.status === "ready" ? portfolio : null;
}
