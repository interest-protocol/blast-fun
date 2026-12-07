"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

import {
  endWalletSession,
  hasWalletSessionHint,
  signInWithWallet,
  type WalletSigner,
  type WalletSignInResult,
} from "#web/components/sign-in/wallet-sign-in-client.ts";

import { reloadForAccountChange, rememberAccountSession, type AccountSession } from "./account-selection";

/**
 * The page's Sui wallet session (Sui wallet sign-in, OA-16). Privy is not
 * involved: the wallet signs one challenge, the web app sets its own
 * HttpOnly session cookie, and every social route accepts that cookie when
 * no Privy token is sent. Script never sees the session; the readable hint
 * cookie says one may exist, and `me` (read with the cookie) says whether it
 * does. A route that finds the session gone clears both cookies.
 */
export type WalletSession = Readonly<{
  /** Sui wallet sign-in is offered: always, under the social feed. */
  available: boolean;
  /** This browser holds the wallet session hint. */
  active: boolean;
  selection: AccountSession | null;
  keepAccount(session: AccountSession | null): boolean;
  /** Connects the wallet, signs the challenge and starts the session. */
  signIn(signer: WalletSigner, signal?: AbortSignal): Promise<WalletSignInResult>;
  /** Ends the wallet session (no-op without one). */
  end(): Promise<void>;
  /** Re-reads the hint, after a response that may have cleared it. */
  refresh(): void;
}>;

const WALLET_REPLACED = "blast:direct-wallet-replaced";

const NONE: WalletSession = {
  available: false,
  active: false,
  selection: null,
  keepAccount: () => false,
  signIn: async () => "failed",
  end: async () => undefined,
  refresh: () => undefined,
};

const WalletSessionContext = createContext<WalletSession>(NONE);

/** The page's wallet session (none without a `WalletSessionProvider`). */
export function useWalletSession(): WalletSession {
  return useContext(WalletSessionContext);
}

// The hint cookie as an external store: the routes set and clear it, then `changed()` re-reads it.
const listeners = new Set<() => void>();
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function changed(): void {
  for (const listener of listeners) listener();
}
const hintSnapshot = () => hasWalletSessionHint(document.cookie);
const noHint = () => false;
const loadWalletSigner = () => import("#web/components/sign-in/sui-wallet-signer.ts");

/** Provides the wallet session to the viewer, the `me` read, the sign-in sheet and sign-out. */
export function WalletSessionProvider({ children, initialSelection = null }: Readonly<{ children: ReactNode; initialSelection?: AccountSession | null }>) {
  const active = useSyncExternalStore(subscribe, hintSnapshot, noHint);
  // Keep this tab scoped to its loaded account until an explicit switch reloads the page.
  const [selection, setSelection] = useState(initialSelection);
  const keepAccount = useCallback((session: AccountSession | null) => {
    if (!rememberAccountSession(session)) {
      return false;
    }
    setSelection(session);
    return true;
  }, []);
  // A wallet session signs in its wallet: its kit (code only) loads now, so the first signature's popup opens without waiting for it.
  useEffect(() => {
    if (active) void loadWalletSigner().catch(() => undefined);
  }, [active]);
  // The direct-wallet cookie is shared across tabs. Drop data scoped to the old address.
  useEffect(() => {
    if (!active || selection === "privy") return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === WALLET_REPLACED) reloadForAccountChange();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [active, selection]);
  const signIn = useCallback(async (signer: WalletSigner, signal?: AbortSignal) => {
    const result = await signInWithWallet(signer, undefined, signal, active);
    if (result === "signed-in") {
      try {
        window.localStorage.setItem(WALLET_REPLACED, crypto.randomUUID());
      } catch {
        // Storage may be disabled. Local session activation still works.
      }
      if (active) {
        // The cookie has already changed, even if the sheet closed during the session request.
        rememberAccountSession("wallet");
        reloadForAccountChange();
      }
    }
    changed();
    return result;
  }, [active]);
  const end = useCallback(async () => {
    if (!hasWalletSessionHint(document.cookie)) return;
    await endWalletSession();
    // Sign-in keeps the wallet connected for trades; sign-out drops it. Loaded on demand: dApp Kit stays out of this bundle.
    await loadWalletSigner().then(({ forgetWalletConnection }) => forgetWalletConnection()).catch(() => undefined);
    changed();
  }, []);
  const value = useMemo<WalletSession>(() => ({ available: true, active, selection, keepAccount, signIn, end, refresh: changed }), [active, selection, keepAccount, signIn, end]);
  return <WalletSessionContext value={value}>{children}</WalletSessionContext>;
}
