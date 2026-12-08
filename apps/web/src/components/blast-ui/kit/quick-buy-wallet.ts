"use client";

import { createContext, useContext } from "react";

import { kitToast } from "./kit-toast.tsx";

/** Why every ⚡ that signs waits right now: the id of a hidden element holding `text`. */
export type QuickBuyWait = Readonly<{ id: string; text: string }>;

export const QuickBuyWalletPending = createContext<QuickBuyWait | null>(null);

/**
 * A known trader waits for the signing wallet; while the session restores the visitor may still be
 * a guest, so the reason names the account rather than a wallet they may not have.
 */
export function quickBuyWaitText(signedIn: boolean): string {
  return signedIn ? "Loading your Blast wallet" : "Loading your account";
}

/** The current wait while a ⚡ that signs must wait, else null. A presale join never waits. */
export function useQuickBuyWait(signs: boolean): QuickBuyWait | null {
  const wait = useContext(QuickBuyWalletPending);
  return signs ? wait : null;
}

export function showQuickBuyWalletPending(signedIn: boolean) {
  kitToast({ tone: "neutral", text: `${quickBuyWaitText(signedIn)}. Try again in a moment.`, wrapText: true }, { id: "quick-buy-wallet-pending" });
}
