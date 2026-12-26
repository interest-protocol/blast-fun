"use client";

import { publicErrorMessage } from "#web/lib/errors.ts";
import { useIsMutating, useMutation, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { shortAddress } from "@blast/core/web/format.ts";
import { PORTFOLIO_UNAVAILABLE, type HomeWallet } from "#web/components/blast-ui/portfolio.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { isReadOutage, recheckFailed } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { warmHoldings } from "./portfolio/warm-holdings";
import { useWalletSuiName } from "../account-wallets";
import { portfolioQuery, walletIdentityQuery, walletIdentityScope } from "../queries";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { sessionWallet, viewerSession } from "../viewer-session";

const noToken = async () => null;

export function useHomeWalletIdentity(enabled = true) {
  return useWalletResolution(enabled).identity;
}

function useWalletResolution(enabled: boolean) {
  const viewer = useSocialViewer();
  const { account, status, refresh, pendingPortfolioWallet } = useSocialAccount();
  const client = useAppQueryClient();
  const hydrated = useHydrated();
  const wallets = account?.wallets;
  const active = enabled && viewer.signedIn && !viewer.sessionPending;
  const embedded = embeddedWalletAddress(wallets, viewerSession(viewer) === "wallet");
  const walletCount = wallets?.length ?? 0;
  const lookUpSigner = active && !embedded && walletCount > 0;
  const scope = walletIdentityScope(viewer);
  const identity = useQuery({
    ...walletIdentityQuery(scope, viewer.getAccessToken ?? noToken),
    enabled: lookUpSigner,
  }, client);
  // A dropped connection says nothing about the signer: keep the last one, and the money it owns, on screen.
  const signer = identity.isError && !isReadOutage(identity.error) ? undefined : identity.data?.address;
  const verified = wallets?.find((wallet) => wallet.address === signer)?.address;
  const address = active ? embedded ?? verified : undefined;
  const pending = lookUpSigner && identity.isPending;
  const { reconnect, reconnected, reconnecting } = useWalletReconnect({
    client, scope, refresh, address, identity, lookUpSigner,
    fixedBySignIn: { active, ready: status === "ready", walletCount, verified },
  });
  const resolved = {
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
    reconnect,
    /** A reconnect ran and the account still has no wallet that signs here: reading again will not fix it. */
    reconnected,
    walletCount,
    accountId: active ? account?.account_id : undefined,
  };
  return { identity: resolved, wallets, pendingPortfolioWallet };
}

/**
 * What a fresh sign-in fixes and reading again does not: on a ready account, a signer read that
 * succeeded yet names no signer the account lists (or none at all), or an account with no wallet.
 * A failed read or an account error stays a reconnect.
 */
export function signInFixes({ active, ready, walletCount, signerRead, verified }: Readonly<{
  active: boolean;
  ready: boolean;
  walletCount: number;
  /** The signer read ran and succeeded. */
  signerRead: boolean;
  verified: string | undefined;
}>): boolean {
  if (!active || !ready) return false;
  return walletCount === 0 || (signerRead && !verified);
}

/**
 * The trader's tap reads the account and the signer again, so a wallet linked since the last read,
 * or a passing error, clears without a reload. Every reader of the wallet sees the same reconnect
 * (one mutation key per viewer), and only that reconnect counts as waiting: the read's own background
 * rechecks never blink the ⚡ or the portfolio. A wallet that checks out ends the episode, so a later
 * mismatch gets its own reconnect first.
 */
function useWalletReconnect({ client, scope, refresh, address, identity, lookUpSigner, fixedBySignIn }: Readonly<{
  client: ReturnType<typeof useAppQueryClient>;
  scope: ReturnType<typeof walletIdentityScope>;
  refresh: () => void;
  address: string | undefined;
  /** The signer read: reread on the tap only while the account has a signer to look up. */
  identity: Readonly<{ isSuccess: boolean; refetch: (options: { throwOnError: true }) => Promise<unknown> }>;
  lookUpSigner: boolean;
  fixedBySignIn: Omit<Parameters<typeof signInFixes>[0], "signerRead">;
}>) {
  const reconnectKey = [...queryKeys.me.walletIdentity(scope), "reconnect"] as const;
  const reconnecting = useIsMutating({ mutationKey: reconnectKey }, client) > 0;
  const { mutate, isSuccess: reconnected, reset } = useMutation({
    mutationKey: reconnectKey,
    mutationFn: async () => {
      refresh();
      // `refresh()` already starts the account read; awaiting it here is what keeps the ⚡ waiting.
      // A read that fails rejects, so the reconnect fails rather than passing for a finished check.
      await Promise.all([
        client.refetchQueries({ queryKey: queryKeys.me.account(), type: "active" }, { cancelRefetch: false, throwOnError: true }),
        lookUpSigner ? identity.refetch({ throwOnError: true }) : null,
      ]);
    },
  }, client);
  useEffect(() => {
    if (address) reset();
  }, [address, reset]);
  const stuck = signInFixes({ ...fixedBySignIn, signerRead: lookUpSigner && identity.isSuccess });
  return {
    reconnect: (onError?: () => void) => mutate(undefined, { onError }),
    reconnected: reconnected && !address && stuck,
    reconnecting,
  };
}

function embeddedWalletAddress(wallets: readonly { kind: string; address: string }[] | undefined, directSession: boolean) {
  if (directSession || wallets?.length !== 1) return undefined;
  const wallet = wallets[0];
  return wallet?.kind === "embedded" ? wallet.address : undefined;
}

/** Whether a signed-in trader's wallet is still loading, or cannot be used until something changes. */
export function homeWalletReadiness({ active, address, sessionPending, status, walletCount, signerPending, reconnecting }: Readonly<{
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

/** Start the wallet-scoped read alongside identity, but publish only the verified signer's query. */
function useWalletSummary(enabled: boolean, demandHoldings: boolean, { identity, wallets, pendingPortfolioWallet }: ReturnType<typeof useWalletResolution>) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const token = viewer.getAccessToken ?? noToken;
  const { address, pending } = identity;
  const candidate = pending ? sessionWallet(wallets, viewerSession(viewer)) : undefined;
  const switching = enabled && viewer.signedIn && viewer.sessionPending && !viewer.signingOut;
  const warm = switching ? pendingPortfolioWallet : candidate;
  useEffect(() => {
    if (!warm) return;
    void client.prefetchQuery({ ...portfolioQuery(token, undefined, true, warm), retry: false });
    // Only the one account-listed candidate can warm rows alongside its summary.
    // Switch hints never qualify. The observer still waits for the verified signer.
    if (demandHoldings && !switching && enabled && viewer.signedIn && !viewer.signingOut) {
      void warmHoldings(client, token, warm);
    }
  }, [warm, client, token, demandHoldings, switching, enabled, viewer.signedIn, viewer.signingOut]);
  // Observe only a listed candidate. Attaching to a switch hint first would cancel the
  // in-flight prefetch when /me lists multiple wallets and the signer is still pending.
  // Enabling at verification rechecks freshness and only exposes the verified key.
  return useQuery({
    ...portfolioQuery(token, undefined, true, address ?? candidate),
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
}

export function useHomeWalletPortfolio(enabled = true, demandHoldings = false) {
  const client = useAppQueryClient();
  const { refresh } = useShellPortfolioContext();
  const resolution = useWalletResolution(enabled);
  const { address, unavailable, walletCount, accountId, reconnect } = resolution.identity;
  const scoped = useWalletSummary(enabled, demandHoldings, resolution);
  const failed = unavailable || (Boolean(address) && scoped.isError && !scoped.data);
  return {
    accountId,
    address,
    walletCount,
    portfolio: address ? scoped.data ?? null : null,
    shellState: failed ? PORTFOLIO_UNAVAILABLE : null,
    /** The wallet was read before, and the last try to read it again failed. */
    outdated: Boolean(address) && scoped.isError && Boolean(scoped.data),
    summaryUpdatedAt: address ? scoped.dataUpdatedAt : 0,
    holdingsMessage: address && scoped.isError ? publicErrorMessage(scoped.error, "Your portfolio couldn’t load.") : undefined,
    retryHoldings: () => {
      if (!address) return reconnect();
      void client.invalidateQueries({ queryKey: queryKeys.me.portfolio() });
    },
    refresh,
  };
}

/** Trading controls stay unavailable until the signing wallet's indexed balances are ready. */
export function useHomeTradingPortfolio(enabled = true) {
  return useHomeTradingWallet(enabled).portfolio;
}

/** The account, its signing wallet and that wallet's balances once they are ready. The address changes at once with the wallet. */
export function useHomeTradingWallet(enabled = true) {
  const { accountId, address, portfolio } = useHomeWalletPortfolio(enabled);
  return { accountId, address, portfolio: portfolio?.wallet_sync?.status === "ready" ? portfolio : null };
}
