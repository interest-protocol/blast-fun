"use client";

import { createContext, useContext } from "react";

import { showToast } from "../show-toast.tsx";
import { toastRegion } from "../toast-region.ts";

/** Why every ⚡ that signs waits right now: the id of a hidden element holding `text`. */
export type QuickBuyWait = Readonly<{ id: string; text: string }>;

export const QuickBuyWalletPending = createContext<QuickBuyWait | null>(null);

/** The visitor is a guest: a press on any ⚡ opens sign-in. The shell says so for every page. */
export const QuickBuyGuest = createContext(false);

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
  showToast(`${quickBuyWaitText(signedIn)}. Try again in a moment.`, { tone: "neutral", id: "quick-buy-wallet-pending" });
}

/** Later than this the page may be ready, and "try again" would come out of nowhere. */
const EARLY_PRESS_MS = 2_000;

/** The same words for a press the page could not take yet: as soon as a message can show, or never. */
export async function answerEarlyBuy(pressedAt: number) {
  await toastRegion.up;
  if (performance.now() - pressedAt < EARLY_PRESS_MS) showQuickBuyWalletPending(false);
}
