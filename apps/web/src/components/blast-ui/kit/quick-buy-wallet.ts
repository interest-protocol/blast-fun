"use client";

import { createContext } from "react";

import { kitToast } from "./kit-toast.tsx";

export const QuickBuyWalletPending = createContext<string | null>(null);
export const QUICK_BUY_WALLET_PENDING_TEXT = "Loading your Blast wallet";

export function showQuickBuyWalletPending() {
  kitToast({ tone: "neutral", text: `${QUICK_BUY_WALLET_PENDING_TEXT}. Try again in a moment.`, wrapText: true }, { id: "quick-buy-wallet-pending" });
}
