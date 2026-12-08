"use client";

import { createContext, useContext } from "react";

import { kitToast } from "./kit-toast.tsx";

export const QuickBuyWalletPending = createContext<string | null>(null);
export const QUICK_BUY_WALLET_PENDING_TEXT = "Loading your Blast wallet";

/**
 * The id of the hidden "Loading your Blast wallet" reason while a ⚡ that signs must wait, else null.
 * A ⚡ that does not sign (a presale join) never waits, so it never shows the waiting look.
 */
export function useQuickBuyWait(signs: boolean): string | null {
  const description = useContext(QuickBuyWalletPending);
  return signs ? description : null;
}

export function showQuickBuyWalletPending() {
  kitToast({ tone: "neutral", text: `${QUICK_BUY_WALLET_PENDING_TEXT}. Try again in a moment.`, wrapText: true }, { id: "quick-buy-wallet-pending" });
}
