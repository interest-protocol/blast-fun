import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { usePrivySession } from "#web/components/auth/privy-session.ts";
import { rotateSession, sessionChanged } from "#web/lib/browser-session.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { selectedAccountSession } from "./account-selection";
import { readSocialAccount } from "./social-account-client";
import { requirePrivyAccessToken } from "./use-active-privy-session";
import type { UseSocialAccount } from "./use-social-account";
import { useWalletSession } from "./WalletSession";

/** Older browsers can hold two unrelated logins. A failed read proves
 * nothing and must not sign anyone out or enable a switch. */
export function useLinkedSession(current: UseSocialAccount) {
  const { ready, authenticated, user, getAccessToken, logout } = usePrivySession();
  const { active, selection, keepAccount, end, refresh } = useWalletSession();
  const client = useAppQueryClient();
  const walletSelected = current.sessionIdentity === "wallet";
  const owner = current.status === "ready" ? current.account?.account_id : undefined;
  const dual = !!owner && active && ready && authenticated && !!user?.id;

  // Pin old dual sessions so loss of one credential cannot select the other.
  useEffect(() => {
    if (dual && !selection && !sessionChanged() && !selectedAccountSession(document.cookie)) {
      keepAccount(walletSelected ? "wallet" : "privy");
    }
  }, [dual, selection, walletSelected, keepAccount]);

  const enabled = dual && selection !== null;
  const inactiveToken = walletSelected ? () => requirePrivyAccessToken(getAccessToken) : async () => null;
  const endInactive = walletSelected ? logout : end;
  const pair = useQuery({
    queryKey: queryKeys.me.linkedSession(enabled ? owner : undefined, user?.id, selection),
    enabled,
    gcTime: 0,
    staleTime: Infinity,
    retry: 2,
    retryDelay: attempt => attempt === 0 ? 500 : 2_000,
    queryFn: async ({ signal }) => {
      const stale = () => signal.aborted || sessionChanged() || selectedAccountSession(document.cookie) !== selection;
      if (!owner || stale()) return false;
      const other = await readSocialAccount({
        getAccessToken: inactiveToken,
        signal,
      });
      if (stale()) return false;
      if (other.status === "signed_out" && !walletSelected) {
        refresh();
        return false;
      }
      if (other.status !== "ready" && other.status !== "signed_out") throw new Error("Account unavailable");
      if (other.account?.account_id === owner) return true;
      // Only end the inactive credential. Wallet DELETE revokes the server session.
      await endInactive();
      rotateSession();
      return false;
    },
  }, client);
  return {
    linkedSession: enabled && pair.data === true,
    linkedSessionPending: enabled && pair.isPending,
  };
}
