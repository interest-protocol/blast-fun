"use client";

import { useLayoutEffect, useRef } from "react";

import { refreshPrivyUser, startPrivy, usePrivySession, type PrivyRuntime } from "#web/components/auth/privy-session.ts";

import { findEmbeddedSuiWallet, hasEmbeddedSuiWallet } from "#web/components/mission-control/privy-embedded-wallet.ts";

import { accountSwitchSignal } from "../account-selection";
import { useSocialViewer } from "../SignInGate";
import { useWalletSession } from "../WalletSession";
import type { WithdrawSigner } from "./withdraw-flow";
import { viewerSession } from "../viewer-session";
import { loadPrivyKey } from "./load-privy-key";

/** What the coins sheet needs from Privy: the embedded Sui wallet, creating it on demand, and signing with it. */
export type PrivyCoinSigner = Readonly<{
  /** Creates the embedded Sui wallet if the account has none (Sui is an extended chain: Privy never creates it at login). */
  createWallet(): Promise<void>;
  /** The sponsored-withdraw signer for the embedded wallet. */
  signer(verifiedAddress: string | null): WithdrawSigner | null;
}>;

/**
 * Wallets being made now, by account. A sheet closed and opened again, or a retry, waits for the one
 * under way: asking Privy again beside it would make the account a second wallet.
 */
const creations = new Map<string, Promise<void>>();

function createSuiWallet(runtime: PrivyRuntime): Promise<void> {
  const account = runtime.user?.id ?? "";
  const underWay = creations.get(account);
  if (underWay) return underWay;
  const creation = createMissingSuiWallet(runtime).finally(() => creations.delete(account));
  creations.set(account, creation);
  return creation;
}

/** Asks Privy itself first: an earlier try may have made the wallet and lost the answer, which this page's copy would not show. */
async function createMissingSuiWallet({ user, refreshUser, createWallet }: PrivyRuntime): Promise<void> {
  const signal = accountSwitchSignal;
  const latest = refreshUser ? await refreshPrivyUser(refreshUser) : user;
  // Switching to another wallet leaves Privy signed in as the same user, so the switch itself is checked too.
  if (signal.aborted || latest?.id !== user?.id) throw new Error("The active account changed.");
  if (!hasEmbeddedSuiWallet(latest)) await createWallet({ chainType: "sui" });
}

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
        await createSuiWallet(current);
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
