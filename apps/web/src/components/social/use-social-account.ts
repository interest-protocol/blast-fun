"use client";

import { publicErrorMessage, PublicError, publicErrorCopy } from "#web/lib/errors.ts";

import type { PrivyAccountReadProof, SocialMeAccount } from "@blast/core/modules/social/contracts/me.ts";
import { useQuery, type QueryClient } from "@tanstack/react-query";

import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import {
  fetchSocialAccount,
  SOCIAL_ACCOUNT_LOADING,
  SOCIAL_ACCOUNT_ERROR,
  socialAccountFromSession,
  type SocialAccountState,
} from "./social-account-client";
import { useWalletSession } from "./WalletSession";
import { useActivePrivySession } from "./use-active-privy-session";
import { useSocialAccountSession, type SocialAccountSessionStatus } from "./use-social-account-session";

export type PrivyAccountSeed = PrivyAccountReadProof & Readonly<{ account: SocialMeAccount }>;

export type UseSocialAccount = SocialAccountState & Readonly<{
  /** Only a second credential verified for this account can fund or switch. */
  linkedSession?: boolean;
  /** A second login is being checked. It cannot grant access while pending. */
  linkedSessionPending?: boolean;
  /** Session provenance; absent in older injected contexts, which cannot confirm a workspace guest. */
  sessionStatus?: SocialAccountSessionStatus;
  /** Auth principal is available before me resolves; wallet hint changes keep this identity. */
  sessionIdentity?: string;
  /** Prefetch only. Never an identity, account membership or trading authorization. */
  pendingPortfolioWallet?: string;
  /** How many wallets the page expects, for the room a list holds while it loads. Never an identity or a list. */
  walletCount?: number;
  /** Reads the account again, e.g. after editing the profile or retrying a failed creation. */
  refresh: () => void;
}>;

/**
 * The page's one shared account state. `SocialSession` (SocialSession.tsx)
 * provides it on social and presale pages, so every reader below it shares a
 * single `me` read and one `refresh` updates them all.
 */
export const SocialAccountContext = createContext<UseSocialAccount | null>(null);

/** Only the first settled session in this document may use the page's answer. */
function useInitialPrivyAccount(
  accountSeed: PrivyAccountSeed | undefined,
  client: QueryClient,
  { hydrated, ready, eligibleDid }: Readonly<{ hydrated: boolean; ready: boolean; eligibleDid: string | null }>,
): (() => SocialAccountState | undefined) | undefined {
  // A client-side layout remount may still have the earlier server payload.
  const [pendingSeed, setPendingSeed] = useState(() => hydrated ? undefined : accountSeed);
  if (ready && pendingSeed) setPendingSeed(undefined);
  if (!eligibleDid || pendingSeed?.did !== eligibleDid || client.getQueryState(queryKeys.me.account(eligibleDid))) {
    return undefined;
  }
  return () => pendingSeed.expiresAtMs > Date.now() ? { status: "ready", account: pendingSeed.account } : undefined;
}

function socialAccountIdentity({ authenticated, user, walletActive, ready }: ReturnType<typeof useActivePrivySession>): string {
  if (authenticated) return user?.id ?? "";
  // The wallet hint leaves the principal unknown while Privy initializes.
  return ready && walletActive ? "wallet" : "";
}

/**
 * Loads the viewer's account, creating saved random defaults when absent,
 * using the Privy access token or wallet session cookie whenever the identity changes or
 * `refresh` is called. With `enabled` false it reads nothing (a shared state
 * is used instead). Without a Privy session mounted, or before its SDK loads
 * when no Privy session is expected, Privy counts as ready and signed out, so
 * a wallet session still reads `me`.
 */
export function useSocialAccountRead(enabled = true, accountSeed?: PrivyAccountSeed): UseSocialAccount {
  const privy = useActivePrivySession();
  const wallet = useWalletSession();
  const hydrated = useHydrated();
  const { getAccessToken, walletActive } = privy;
  const ready = hydrated && privy.ready;
  const authenticated = privy.authenticated;
  const identity = socialAccountIdentity(privy);
  const walletRefresh = wallet.refresh;
  const client = useAppQueryClient();
  const tokenSource = useRef(getAccessToken);
  useEffect(() => {
    tokenSource.current = getAccessToken;
  }, [getAccessToken]);

  const settled = socialAccountFromSession({ ready, authenticated, wallet: walletActive });
  // One `me` read per signed-in identity (a shared query, OA-38), again on `refresh`.
  const enabledRead = settled === null && enabled;
  // An unresolved session uses the idle key, leaving the verified principal's entry available to seed.
  const queryKey = queryKeys.me.account(ready ? identity : "");
  const initialData = useInitialPrivyAccount(accountSeed, client, {
    hydrated,
    ready,
    eligibleDid: enabledRead && authenticated ? identity : null,
  });

  const query = useQuery(
    {
      queryKey,
      initialData,
      queryFn: async ({ signal }) => {
        const result = await fetchSocialAccount({ getAccessToken: async () => authenticated ? tokenSource.current() : null, signal });
        if (result.status === "error") throw new PublicError(publicErrorCopy(result.code, "Your account could not load. Try again."), result);
        return result;
      },
      // One answer per ask: a failed read clears through the client's outage recheck (`recheckFailed`), not a retry ladder.
      retry: false,
      enabled: enabledRead,
      // A context consumer already receives updates from SocialSession.
      subscribed: enabled,
      // The account changes only by this viewer's own actions, which call `refresh`.
      staleTime: Number.POSITIVE_INFINITY,
    },
    client,
  );
  const fetched = enabledRead ? query.data : undefined;
  // Retain the read's provenance even when a refused wallet response clears its hint.
  const state = settled ?? fetched ?? (query.isError ? SOCIAL_ACCOUNT_ERROR : SOCIAL_ACCOUNT_LOADING);
  const { sessionStatus, resetRefusal } = useSocialAccountSession({ ready, authenticated, wallet: walletActive, accountState: state });
  const refresh = useCallback(() => {
    resetRefusal();
    void client.invalidateQueries({ queryKey: queryKeys.me.account(identity), exact: true });
  }, [client, identity, resetRefusal]);

  // A wallet session `me` refused has had its cookies cleared: re-read the hint.
  const refusedAt = fetched?.status === "signed_out" ? query.dataUpdatedAt : 0;
  useEffect(() => {
    if (refusedAt !== 0) walletRefresh();
  }, [refusedAt, walletRefresh]);

  // A refresh keeps the same user's last answer until the new one arrives, so
  // the shell and the page do not fall back to loading in between.
  const message = state.status === "error"
    ? fetched?.message ?? publicErrorMessage(query.error, "Your account could not load. Try again.")
    : undefined;
  return useMemo(() => ({
    status: state.status,
    account: state.account,
    sessionStatus,
    sessionIdentity: identity,
    ...(message === undefined ? {} : { message }),
    refresh,
  }), [state, sessionStatus, identity, message, refresh]);
}

/**
 * The caller's Blast Account for social pages: `{ status, account, refresh }`
 * (statuses in `social-account-client.ts`). Below a `SocialSession` it is the
 * page's shared state; elsewhere it reads `me` itself.
 */
export function useSocialAccount(): UseSocialAccount {
  const shared = useContext(SocialAccountContext);
  const own = useSocialAccountRead(shared === null);
  return shared ?? own;
}
