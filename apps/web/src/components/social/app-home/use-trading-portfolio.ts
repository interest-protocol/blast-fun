"use client";

import { useIsMutating, useMutation, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { shortAddress } from "@blast/core/web/format.ts";
import { PORTFOLIO_UNAVAILABLE, type HomeWallet } from "#web/components/blast-ui/portfolio.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { recheckFailed } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useWalletSuiName } from "../account-wallets";
import { portfolioQuery, walletIdentityQuery, walletIdentityScope } from "../queries";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";

const noToken = async () => null;

export function useHomeWalletIdentity(enabled = true) {
  const viewer = useSocialViewer();
  const { account, status, refresh } = useSocialAccount();
  const client = useAppQueryClient();
  const hydrated = useHydrated();
  const wallets = account?.wallets;
  const active = enabled && viewer.signedIn && !viewer.sessionPending;
  const embedded = embeddedWalletAddress(wallets, viewer.sessionIdentity === "wallet");
  const walletCount = wallets?.length ?? 0;
  const lookUpSigner = active && !embedded && walletCount > 0;
  const scope = walletIdentityScope(viewer);
  const identity = useQuery({
    ...walletIdentityQuery(scope, viewer.getAccessToken ?? noToken),
    enabled: lookUpSigner,
  }, client);
  const signer = identity.isError ? undefined : identity.data?.address;
  const verified = wallets?.find((wallet) => wallet.address === signer)?.address;
  const address = active ? embedded ?? verified : undefined;
  const pending = lookUpSigner && identity.isPending;
  // A signer the account does not list, or a failed read: the trader's tap reads both again, so a
  // wallet linked since the last read, or a passing error, clears without a reload. Every reader of
  // the wallet sees the same reconnect (one mutation key per viewer), and only that reconnect counts
  // as waiting: the read's own background rechecks never blink the ⚡ or the portfolio.
  const reconnectKey = [...queryKeys.me.walletIdentity(scope), "reconnect"] as const;
  const reconnecting = useIsMutating({ mutationKey: reconnectKey }, client) > 0;
  const { mutate, isSuccess: reconnected, reset } = useMutation({
    mutationKey: reconnectKey,
    mutationFn: async () => {
      refresh();
      await Promise.all([
        client.refetchQueries({ queryKey: queryKeys.me.account(), type: "active" }, { cancelRefetch: false }),
        lookUpSigner ? identity.refetch() : null,
      ]);
    },
  }, client);
  // A wallet that checks out ends the episode: a later mismatch gets its own reconnect first.
  useEffect(() => {
    if (address) reset();
  }, [address, reset]);
  return {
    address,
    pending,
    ...homeWalletReadiness({
      active,
      address,
      // Before hydration every visitor's session reads as pending and nothing can be pressed yet,
      // so the server paint keeps guests' Quick Buy live instead of greying it for everyone.
      sessionPending: enabled && hydrated && viewer.sessionPending === true,
      status,
      walletCount,
      signerPending: identity.isPending,
      reconnecting,
    }),
    reconnect: () => mutate(),
    /** A reconnect ran and the wallet still does not check out: reading again will not fix it. */
    reconnected: reconnected && !address,
    walletCount,
    accountId: active ? account?.account_id : undefined,
  };
}

function embeddedWalletAddress(wallets: readonly { kind: string; address: string }[] | undefined, directSession: boolean) {
  if (directSession || wallets?.length !== 1) return undefined;
  const wallet = wallets[0];
  return wallet?.kind === "embedded" ? wallet.address : undefined;
}

function homeWalletReadiness({ active, address, sessionPending, status, walletCount, signerPending, reconnecting }: Readonly<{
  active: boolean;
  address: string | undefined;
  sessionPending: boolean;
  status: ReturnType<typeof useSocialAccount>["status"];
  walletCount: number;
  signerPending: boolean;
  reconnecting: boolean;
}>) {
  if (!active || address) return { unavailable: false, walletPending: sessionPending };
  const unavailable = status === "error" || (status === "ready" && (walletCount === 0 || !signerPending));
  return { unavailable, walletPending: reconnecting || !unavailable };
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
