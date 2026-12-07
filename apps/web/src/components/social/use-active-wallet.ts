import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { walletIdentityQuery, walletIdentityScope } from "./queries.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";

const walletCookie = async () => null;

/** The same identity query can be read on demand by the transaction hosts. */
export function useActiveWalletQuery() {
  const viewer = useSocialViewer();
  const scope = walletIdentityScope(viewer);
  const getAccessToken = viewer.getAccessToken ?? walletCookie;
  return useMemo(() => walletIdentityQuery(scope, getAccessToken), [scope, getAccessToken]);
}

/** Resolve the account menu's active session independently of its linked wallets and balances. */
export function useActiveWallet(enabled = true, options: { refetchOnReconnect?: boolean } = {}) {
  const viewer = useSocialViewer();
  const active = enabled && viewer.signedIn && !viewer.sessionPending;
  const query = useQuery({
    ...useActiveWalletQuery(),
    ...options,
    enabled: active,
  }, useAppQueryClient());
  const error = query.error;
  const outage = error instanceof PublicError && (error.httpStatus === null ? error.code === "network_unavailable" : error.httpStatus >= 500 || error.httpStatus === 429);
  return {
    wallet: active && (query.isSuccess || outage) ? query.data ?? null : null,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
