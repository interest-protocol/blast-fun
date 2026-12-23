"use client";

import { useLayoutEffect, useRef } from "react";

import { startPrivy, usePrivySession } from "#web/components/auth/privy-session.ts";

import { findEmbeddedSuiWallet, hasEmbeddedSuiWallet } from "#web/components/mission-control/privy-embedded-wallet.ts";

import { accountSwitchSignal } from "../account-selection";
import { useSocialViewer } from "../SignInGate";
import { useWalletSession } from "../WalletSession";
import type { WithdrawSigner } from "./withdraw-flow";
import { viewerSession } from "../viewer-session";
import { loadPrivyKey } from "./load-privy-key";

/** What the coins sheet needs from Privy: the embedded Sui wallet, creating it on demand, and signing with it. */
export type PrivyCoinSigner = Readonly<{
  /** Creates the embedded Sui wallet (Sui is an extended chain: Privy never creates it at login). */
  createWallet(): Promise<void>;
  /** The sponsored-withdraw signer for the embedded wallet. */
  signer(verifiedAddress: string | null): WithdrawSigner | null;
}>;

/**
 * Registers the Privy signer while it is mounted, under a Privy session
 * provider (`usePrivySessionMounted`). Its actions wait for the session's
 * SDK, which may still be starting on a restored session, and fail only if
 * Privy does not start.
 */
export function PrivyCoinSignerBridge({ onChange }: Readonly<{ onChange: (signer: PrivyCoinSigner | null) => void }>) {
  const session = usePrivySession();
  const { load } = session;
  const { selection } = useWalletSession();
  const { sessionIdentity } = useSocialViewer();
  const active = selection !== "wallet" && viewerSession({ sessionIdentity }) !== "wallet";
  const runtime = active ? session.runtime : null;
  const latest = useRef(runtime);
  useLayoutEffect(() => {
    latest.current = runtime;
  });
  useLayoutEffect(() => {
    if (!active) {
      return;
    }
    let registered = true;
    const signal = accountSwitchSignal;
    const isActive = () => registered && !signal.aborted;
    const embedded = (address: string | null) =>
      address && isActive() && latest.current?.authenticated ? findEmbeddedSuiWallet(latest.current.user, address) : null;
    function signingRuntime(address: string) {
      const current = latest.current;
      if (!current || embedded(address)?.address !== address) throw new Error("The active account changed.");
      return current;
    }
    onChange({
      async createWallet() {
        if (!isActive()) throw new Error("The active account changed.");
        const current = latest.current ?? await startPrivy(load);
        if (!isActive()) throw new Error("The active account changed.");
        if (hasEmbeddedSuiWallet(current.user)) {
          throw new Error("Check your existing Blast wallet before creating another.");
        }
        await current.createWallet({ chainType: "sui" });
      },
      signer(verifiedAddress) {
        const wallet = embedded(verifiedAddress);
        if (!wallet) return null;
        return {
          fee: "sponsored",
          address: wallet.address,
          async signTransaction(bytes, press) {
            const { privySuiSigner } = await loadPrivyKey();
            const key = privySuiSigner(wallet, (input) => signingRuntime(wallet.address).signRawHash(input));
            press?.throwIfAborted();
            const { signature } = await key.signTransaction(bytes);
            signingRuntime(wallet.address);
            return signature;
          },
        };
      },
    });
    return () => {
      registered = false;
      onChange(null);
    };
  }, [active, load, onChange]);
  return null;
}
