"use client";

import { useCallback, useEffect, type ReactNode } from "react";

import { usePrivySession, type PrivySession } from "#web/components/auth/privy-session.ts";
import { browserPrivySession } from "#web/components/auth/privy-stored-session.ts";
import { useRestorePrivyWallet } from "#web/components/auth/privy-wallet-picker.ts";
import type { ActivitySession } from "#web/components/analytics/account-activity.ts";
import { AccountActivity } from "#web/components/analytics/AccountActivity.tsx";
import { isAccountActivityEnabled } from "#web/components/analytics/activity-enabled.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import {
  refreshSocialXHandle,
  socialViewerProps,
} from "./social-account-client";

import { SocialViewerProvider } from "./SignInGate";
import {
  SocialAccountContext,
  useSocialAccountRead,
  type PrivyAccountSeed,
} from "./use-social-account";
import { useWalletSession, WalletSessionProvider } from "./WalletSession";
import type { AccountSession } from "./account-selection";
import { useActivePrivySession } from "./use-active-privy-session";
import { clearMemberCookie, setMemberCookie } from "./member-cookie";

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
  return (
    <WalletSessionProvider initialSelection={initialSelection}>
      <SocialSessionViewer accountSeed={accountSeed}>{children}</SocialSessionViewer>
    </WalletSessionProvider>
  );
}

function SocialSessionViewer({ children, accountSeed }: SessionContent) {
  const privy = useActivePrivySession();
  useRestorePrivyWallet(privy.ready && privy.authenticated ? privy.user?.wallet : undefined);
  const wallet = useWalletSession();
  const account = useSocialAccountRead(true, accountSeed);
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
  useMemberCookie(privy.walletActive);
  const { end, keepAccount } = wallet;
  const { logout: privyLogout } = privy;
  const logout = useCallback(async () => {
    await end();
    await privyLogout();
    keepAccount(null);
    clearMemberCookie();
  }, [end, keepAccount, privyLogout]);
  const activityEnabled = isAccountActivityEnabled();
  const activitySession = activityEnabled
    ? settledActivitySession(account, privy, privy.walletActive)
    : null;
  return (
    <SocialAccountContext value={account}>
      <SocialViewerProvider
        sessionIdentity={account.sessionIdentity}
        accountId={account.account?.account_id ?? null}
        {...socialViewerProps({ ...privy, logout }, account, privy.walletActive)}
      >
        {activityEnabled && <AccountActivity session={activitySession} />}
        {children}
      </SocialViewerProvider>
    </SocialAccountContext>
  );
}

/**
 * Any live session, fresh or restored from local storage, keeps this browser
 * on strict pages from its next load. Privy's own state, not the active
 * account's: a live Privy session counts while the wallet account is chosen.
 */
function useMemberCookie(walletActive: boolean) {
  const rawPrivy = usePrivySession();
  const signedIn = (rawPrivy.ready && rawPrivy.authenticated) || walletActive;
  useEffect(() => {
    // A stored Privy token counts at hydration, before (or without) Privy's SDK starting.
    if (signedIn || browserPrivySession()) setMemberCookie();
  }, [signedIn]);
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
    account.sessionIdentity === "wallet" &&
    walletActive &&
    !privy.authenticated
  ) {
    return { accountId, identity: "wallet", mode: "wallet" };
  }
  return null;
}
