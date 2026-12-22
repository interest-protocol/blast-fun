"use client";

import { useCallback, useRef } from "react";

import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { accountSwitchSignal } from "./account-selection.ts";
import { blastWalletSigner } from "./commit/commit-signers.ts";
import type { PrivyCoinSigner } from "./coins/signers.tsx";
import { useSocialViewer } from "./SignInGate.tsx";
import { useActiveWalletQuery } from "./use-active-wallet.ts";

/** Who pays an order the server built (`payServerOrder`): the signed-in trader's Blast wallet, read fresh at the press. */
export function useServerPayer() {
  const queries = useAppQueryClient();
  const { getAccessToken } = useSocialViewer();
  const walletQuery = useActiveWalletQuery();
  const privyMounted = usePrivySessionMounted();
  const privy = useRef<PrivyCoinSigner | null>(null);
  const onPrivy = useCallback((signer: PrivyCoinSigner | null) => { privy.current = signer; }, []);
  return {
    /** The Privy signer bridge's `onChange`, to mount `PrivyCoinSignerBridge` with; null while Privy is not mounted. */
    bridge: privyMounted ? onPrivy : null,
    /** Null while the wallet or its signer is not ready. `api.signal` ends with the account that pressed, so a switch while its wallet asks sends nothing. */
    async payer() {
      const signal = accountSwitchSignal;
      const wallet = await queries.fetchQuery({ ...walletQuery, staleTime: 0 }).catch(() => null);
      const signer = blastWalletSigner(wallet, (at) => privy.current?.signer(at) ?? null);
      if (signal.aborted) return null;
      return getAccessToken && wallet?.address && signer ? { api: { getAccessToken, signal }, address: wallet.address, signer } : null;
    },
  };
}
