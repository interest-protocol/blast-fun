import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { useQuery } from "@tanstack/react-query";

import { isReadOutage } from "#web/lib/query/client.ts";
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

/**
 * Taken at a press: whether the account still trades with the wallet that signs it. One that drops out for a moment is
 * still the same one, also when the form that asked is gone; only another wallet ends a trade that was not sent yet.
 */
export function useCaptureActiveWallet(): () => (address: string) => boolean {
  const queries = useAppQueryClient();
  const { queryKey } = useActiveWalletQuery();
  const latest = useRef(queryKey);
  useLayoutEffect(() => {
    latest.current = queryKey;
  }, [queryKey]);
  return useCallback(() => {
    const pressed = latest.current;
    return (address) => {
      const active = queries.getQueryData(pressed)?.address;
      return !active || normalizeSuiAddress(active) === normalizeSuiAddress(address);
    };
  }, [queries]);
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
  return {
    wallet: active && (query.isSuccess || isReadOutage(query.error)) ? query.data ?? null : null,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
