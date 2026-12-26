"use client";

import { useSocialViewer } from "../SignInGate.tsx";
import { fetchWalletBalance } from "./coins-client.ts";

/**
 * For a buyer told they are short: whether their Blast wallet holds `atoms` of the coin now, read from the chain at
 * the press. No answer counts as yes, as paying asks the server again anyway.
 */
export function useBalanceCheck() {
  const { getAccessToken } = useSocialViewer();
  return async (coinType: string, atoms: bigint): Promise<boolean> => {
    if (!getAccessToken) return true;
    const read = await fetchWalletBalance({ getAccessToken }, coinType);
    return read.status !== "ok" || BigInt(read.body.atoms) >= atoms;
  };
}
