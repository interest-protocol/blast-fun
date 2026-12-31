"use client";

import { useCallback, useRef } from "react";

import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { accountSwitchSignal } from "./account-selection.ts";
import { blastWalletSigner } from "./commit/commit-signers.ts";
import type { PrivyCoinSigner } from "./coins/signers.tsx";
import { useSocialViewer } from "./SignInGate.tsx";
import { useActiveWallet, useActiveWalletQuery } from "./use-active-wallet.ts";

export const PAYER_CHANGED = "Your wallet changed, and nothing was paid. Check it, then try again.";

/** Who pays an order the server built (`payServerOrder`): the signed-in trader's Blast wallet, read fresh at the press. It must be the wallet the page shows. */
export function useServerPayer() {
  const queries = useAppQueryClient();
  const { getAccessToken } = useSocialViewer();
  const walletQuery = useActiveWalletQuery();
  const shown = useActiveWallet().wallet?.address ?? null;
  const privyMounted = usePrivySessionMounted();
  const privy = useRef<PrivyCoinSigner | null>(null);
  const onPrivy = useCallback((signer: PrivyCoinSigner | null) => { privy.current = signer; }, []);
  return {
    /** The Privy signer bridge's `onChange`, to mount `PrivyCoinSignerBridge` with; null while Privy is not mounted. */
    bridge: privyMounted ? onPrivy : null,
    /** The wallet the page shows, which a press on Pay names. */
    shown,
    /** Null while the wallet or its signer is not ready, `"changed"` when another wallet took the place of the one shown. `api.signal` ends with the account that pressed, so a switch while its wallet asks sends nothing. */
    async payer() {
      const signal = accountSwitchSignal;
      const wallet = await queries.fetchQuery({ ...walletQuery, staleTime: 0 }).catch(() => null);
      const signer = blastWalletSigner(wallet, (at) => privy.current?.signer(at) ?? null);
      if (signal.aborted || !getAccessToken || !wallet?.address || !signer || !shown) return null;
      return wallet.address === shown ? { api: { getAccessToken, signal }, address: wallet.address, signer } : "changed" as const;
    },
  };
}
