"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { HeaderWalletPreview } from "#web/components/blast-ui/header-profile-preview.ts";
import { usePrivySession, type PrivySession } from "#web/components/auth/privy-session.ts";
import { useRestorePrivyWallet } from "#web/components/auth/privy-wallet-picker.ts";
import type { ActivitySession } from "#web/components/analytics/account-activity.ts";
import { AccountActivity } from "#web/components/analytics/AccountActivity.tsx";
import { isAccountActivityEnabled } from "#web/components/analytics/activity-enabled.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { makeQueryClient } from "#web/lib/query/client.ts";
import { QueryProvider, useAppQueryClient } from "#web/lib/query/provider.tsx";

import {
  refreshSocialXHandle,
  socialViewerProps,
} from "./social-account-client";

import { SocialViewerProvider, type LeaveWallet } from "./SignInGate";
import {
  SocialAccountContext,
  useSocialAccountRead,
  type PrivyAccountSeed,
} from "./use-social-account";
import { useWalletSession, WalletSessionProvider, type SwitchCandidate } from "./WalletSession";
import { accountSwitchPreview, subscribeAccountSwitch, setAccountSwitchVerifying, switchAccountSession, type AccountSession } from "./account-selection";
import { useActivePrivySession } from "./use-active-privy-session";
import { HOME_FEED_ENDPOINT } from "./feed-client";
import { showWallet } from "./app-home/wallet/wallet-store";
import { useTransactionDelay } from "./use-transaction-delay.tsx";
import { viewerSession } from "./viewer-session";

type AccountScope = Readonly<{
  client: ReturnType<typeof makeQueryClient>;
  selection: AccountSession | null;
  generation: number;
  candidate?: SwitchCandidate;
}>;

type SessionContent = Readonly<{ children: ReactNode; accountSeed?: PrivyAccountSeed }>;

/**
 * The social layer of a launch page, inside the Privy session (the presale
 * provider root's `WalletProvider`). The viewer of every sign-in gate below
 * it is signed in through either session (OA-16): Privy (X, Google, EVM and
 * Solana wallets; its access token goes as Bearer) or a Sui wallet session
 * (Slush; its HttpOnly cookie goes on same-origin calls). Its callsign comes
 * from `me`; signing out ends both sessions. It shares one `me` read with
 * every `useSocialAccount` below it. New accounts get saved random identities
 * during that load; the sign-in sheet lives in the app shell (`SocialShell`).
 */
export function SocialSession({ children, initialSelection = null, accountSeed }: SessionContent & Readonly<{ initialSelection?: AccountSession | null }>) {
  const inherited = useAppQueryClient();
  const [scope, setScope] = useState<AccountScope>({ client: inherited, selection: initialSelection, generation: 0 });
  const activeClient = useRef(inherited);
  const activateVerified = useCallback((selection: AccountSession, candidate?: SwitchCandidate) => {
    showWallet(null);
    const client = candidate?.client ?? makeQueryClient();
    // Only the anonymous For You pages survive. Viewer overlays have their own cache.
    const key = queryKeys.feed.list(HOME_FEED_ENDPOINT);
    const feed = activeClient.current.getQueryState(key);
    if (feed?.status === "success" && !feed.isInvalidated) {
      client.setQueryData(key, feed.data, { updatedAt: feed.dataUpdatedAt });
    }
    setScope((previous) => ({ client, selection, candidate, generation: previous.generation + 1 }));
  }, []);
  // Unlock only after the new tree commits and the old forms and signer callbacks have detached.
  useLayoutEffect(() => {
    if (activeClient.current === scope.client) return;
    activeClient.current.clear();
    activeClient.current = scope.client;
    setAccountSwitchVerifying(false);
  }, [scope.client]);
  return (
    <QueryProvider client={scope.client}>
      <WalletSessionProvider key={scope.generation} initialSelection={scope.selection} activateVerified={activateVerified}>
        <SocialSessionViewer candidate={scope.candidate} accountSeed={scope.generation === 0 ? accountSeed : undefined}>{children}</SocialSessionViewer>
      </WalletSessionProvider>
    </QueryProvider>
  );
}

function useSessionAccount(accountSeed?: PrivyAccountSeed, candidate?: SwitchCandidate) {
  const account = useSocialAccountRead(true, accountSeed);
  // Only the first account lookup in this fresh query client may use the switch hint.
  const [initialWallet, setInitialWallet] = useState(candidate);
  const pendingPortfolioWallet = initialWallet && account.status === "loading" && account.sessionIdentity === initialWallet.sessionIdentity
    ? initialWallet.address : undefined;
  if (initialWallet && !pendingPortfolioWallet) setInitialWallet(undefined);
  return useMemo(() => pendingPortfolioWallet ? { ...account, pendingPortfolioWallet } : account,
    [account, pendingPortfolioWallet]);
}

// Keep the same non-interactive header across the verified viewer remount.
// Drop the handoff after five seconds even if the network never settles.
function useSwitchPreview(account: ReturnType<typeof useSessionAccount>, user?: string) {
  const client = useAppQueryClient();
  const switching = useSyncExternalStore(subscribeAccountSwitch, accountSwitchPreview, () => undefined);
  const session = account.sessionIdentity;
  const owner = account.account?.account_id;
  const pending = switching && switching.source === client && switching.user === user
    && switching.sourceSession === session && switching.sourceAccount === owner ? switching : undefined;
  const [handoff, setHandoff] = useState(() => {
    if (!switching || switching.target !== client || switching.user !== user || !owner || switching.sessionIdentity !== session) return;
    const { address, snapshot } = switching;
    return { address, snapshot, user, session, owner };
  });
  const retained = handoff && handoff.session === session && handoff.owner === owner && handoff.user === user ? handoff : undefined;
  if (handoff && !retained) setHandoff(undefined);
  const preview = pending ?? retained;
  const [expiredAt, setExpiredAt] = useState(0);
  const expires = preview?.snapshot?.expiresAt;
  useEffect(() => {
    if (!handoff) return;
    const timer = setTimeout(() => setHandoff(undefined), 5_000);
    return () => clearTimeout(timer);
  }, [handoff]);
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(() => setExpiredAt(expires), Math.max(0, expires - Date.now()));
    return () => clearTimeout(timer);
  }, [expires]);
  return useMemo(() => {
    if (!preview) return;
    const snapshot = expires && expires > expiredAt ? preview.snapshot : undefined;
    return { address: preview.address, sui: snapshot?.sui, positions: pending ? undefined : snapshot?.positions };
  }, [preview, expiredAt, expires, pending]);
}

function SwitchPreviewProvider({ account, privy, signingOut, children }: Readonly<{
  account: ReturnType<typeof useSessionAccount>;
  privy: ReturnType<typeof useActivePrivySession>;
  signingOut: boolean;
  children: ReactNode;
}>) {
  const preview = useSwitchPreview(account, privy.user?.id);
  const visible = !signingOut && account.sessionStatus === "authenticated";
  return <HeaderWalletPreview value={visible ? preview : undefined}>{children}</HeaderWalletPreview>;
}

function delayAccount(account: ReturnType<typeof useSessionAccount>, signingOut: boolean) {
  return {
    accountId: account.account?.account_id,
    retryAccount: account.status === "error" ? account.refresh : undefined,
    pending: signingOut || account.status === "loading" || account.status === "error",
  };
}

function SocialSessionViewer({ children, accountSeed, candidate }: SessionContent & { candidate?: SwitchCandidate }) {
  const privy = useActivePrivySession();
  useRestorePrivyWallet(privy.ready && privy.authenticated ? privy.user?.wallet : undefined);
  const wallet = useWalletSession();
  const account = useSessionAccount(accountSeed, candidate);
  const client = useAppQueryClient();
  const privyId = privy.ready && privy.authenticated ? privy.user?.id : null;
  const linkedAccounts = privy.user?.linkedAccounts;
  const linkedX = linkedAccounts?.find((link) => link.type === "twitter_oauth");
  const hasNoXLink = linkedAccounts !== undefined && linkedX === undefined;
  const { subject: linkedXSubject, username: linkedXHandle } = linkedX ?? {};
  const accountSettled = account.status !== "loading";
  // The server can still fill a missing subject, even with the same handle.
  const hasSyncedXHandle = Boolean(
    linkedXSubject && linkedXHandle &&
    account.status === "ready" && account.sessionIdentity === privyId &&
    account.account?.verified && account.account.x_handle === linkedXHandle,
  );
  const { getAccessToken } = privy;
  useEffect(() => {
    if (!privyId || !accountSettled || hasNoXLink || hasSyncedXHandle) {
      return;
    }
    const controller = new AbortController();
    void refreshSocialXHandle({
      getAccessToken,
      signal: controller.signal,
    }).then(async (updated) => {
      if (!updated || controller.signal.aborted) return;
      // Discard a pre-refresh me read before requesting the updated identity.
      const accountQuery = { queryKey: queryKeys.me.account(privyId), exact: true };
      await client.cancelQueries(accountQuery);
      if (controller.signal.aborted) {
        return;
      }
      await Promise.all([
        client.invalidateQueries(accountQuery),
        client.invalidateQueries({ queryKey: queryKeys.profiles.all }),
      ]);
    });
    return () => controller.abort();
  }, [privyId, accountSettled, hasNoXLink, hasSyncedXHandle, linkedXSubject, linkedXHandle, getAccessToken, client]);
  const { end, keepAccount } = wallet;
  const { logout: privyLogout } = privy;
  const [signingOut, setSigningOut] = useState(false);
  const signOutInFlight = useRef<Promise<void> | null>(null);
  const logout = useCallback(() => {
    if (signOutInFlight.current) return signOutInFlight.current;
    setSigningOut(true);
    const attempt = (async () => {
      const walletEnded = await end().then(() => true, () => false);
      await privyLogout();
      keepAccount(null);
      if (!walletEnded) throw new Error("The wallet session did not end.");
    })().finally(() => {
      signOutInFlight.current = null;
      setSigningOut(false);
    });
    signOutInFlight.current = attempt;
    return attempt;
  }, [end, keepAccount, privyLogout]);
  const viewer = socialViewerProps(privy, account, privy.walletActive);
  const delayDialog = useTransactionDelay({ ...delayAccount(account, signingOut), getAccessToken: viewer.getAccessToken });
  const leaveWallet = useLeaveWallet();
  const activityEnabled = isAccountActivityEnabled();
  const activitySession = activityEnabled
    ? settledActivitySession(account, privy, privy.walletActive)
    : null;
  return (
    <SocialAccountContext value={account}>
      <SocialViewerProvider
        signingOut={signingOut}
        sessionIdentity={account.sessionIdentity}
        accountId={account.account?.account_id ?? null}
        {...viewer}
        signOut={logout}
        leaveWallet={leaveWallet}
      >
        {delayDialog}
        {activityEnabled && <AccountActivity session={activitySession} />}
        <SwitchPreviewProvider account={account} privy={privy} signingOut={signingOut}>
          {children}
        </SwitchPreviewProvider>
      </SocialViewerProvider>
    </SocialAccountContext>
  );
}

/**
 * Leaves a wallet session the server already ended. No DELETE (it clears whichever wallet cookie the browser holds
 * by then) and no Privy logout (that sign-in can be another account's): the tab reloads into this browser's Privy
 * session, or signed out without one. A browser holds one wallet cookie, shared by its tabs; if another tab signed a
 * wallet in meanwhile, the reload opens that sign-in like any other tab would, and nothing here deletes it.
 */
function useLeaveWallet(): LeaveWallet {
  // This browser's Privy sign-in, not the tab's active session (which hides it while a wallet session runs).
  const browserPrivy = usePrivySession();
  const privySignedIn = browserPrivy.ready && browserPrivy.authenticated;
  return useCallback(async (beforeReload) => {
    beforeReload?.(privySignedIn);
    if (!switchAccountSession(privySignedIn ? "privy" : null)) throw new Error("The wallet session did not end.");
  }, [privySignedIn]);
}

function settledActivitySession(
  account: ReturnType<typeof useSocialAccountRead>,
  privy: PrivySession,
  walletActive: boolean,
): ActivitySession | null {
  if (
    account.status !== "ready" ||
    !account.account ||
    account.sessionStatus !== "authenticated"
  ) {
    return null;
  }
  const accountId = account.account.account_id;
  const privyId = privy.ready && privy.authenticated ? privy.user?.id : null;
  if (
    privy.ready &&
    privy.authenticated &&
    privyId &&
    account.sessionIdentity === privyId
  ) {
    return {
      accountId,
      identity: privyId,
      mode: "privy",
      getAccessToken: privy.getAccessToken,
    };
  }
  if (
    viewerSession(account) === "wallet" &&
    walletActive &&
    !privy.authenticated
  ) {
    return { accountId, identity: "wallet", mode: "wallet" };
  }
  return null;
}
