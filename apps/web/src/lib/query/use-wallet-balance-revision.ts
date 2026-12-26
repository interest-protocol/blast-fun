"use client";

import { useCallback, useSyncExternalStore } from "react";

import { onWalletBalanceRevision, walletBalanceRevision } from "./invalidate.ts";
import { useAppQueryClient } from "./provider.tsx";

const none = () => 0;

/** Changes after each of the trader's own changes to their balances (a trade, a deposit), so a number read before one can be told from a number read after. */
export function useWalletBalanceRevision(): number {
  const client = useAppQueryClient();
  const subscribe = useCallback((listener: () => void) => onWalletBalanceRevision(client, listener), [client]);
  return useSyncExternalStore(subscribe, () => walletBalanceRevision(client), none);
}
