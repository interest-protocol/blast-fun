"use client";

import { useQueries } from "@tanstack/react-query";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { resolveDefaultSuiName } from "#web/lib/sui-address-input.ts";

const NAME_MS = 300_000;

/** The `.sui` names of these wallets, from the cache the wallet switcher keeps. Pass only the wallets in view. */
export function useSuiNames(wallets: readonly string[]): ReadonlyMap<string, string> {
  const reads = useQueries({ queries: wallets.map(address => ({
    queryKey: queryKeys.suiName(address),
    queryFn: () => resolveDefaultSuiName(address),
    staleTime: NAME_MS, gcTime: NAME_MS, refetchOnWindowFocus: false, retry: false,
  })) }, useAppQueryClient());
  const names = new Map<string, string>();
  wallets.forEach((wallet, i) => {
    const name = reads[i]?.data;
    if (name) names.set(wallet, name);
  });
  return names;
}
