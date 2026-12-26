"use client";

import { useEffect, useMemo, useRef } from "react";

import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import type { QuickPay } from "#web/components/blast-ui/preset-prefs.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";

import { useServedWallet } from "./served-wallet";
import { useAccountSwitchPending } from "./use-header-account-state";
import { liveSummary, walletUnpriced } from "./app-home/portfolio/portfolio-model";
import { shellPortfolioSummary } from "./use-shell-portfolio";

export type ServedBalance = Readonly<{ address: string; state: PortfolioSummaryState; balances: Readonly<Record<QuickPay, string>> | null }>;

/**
 * The balance that came with the page, for the header and the dock to show while the wallet's own summary still
 * loads. Null once that summary is in, for any other wallet, during a switch and in the server's HTML: the
 * reader's hidden amounts are only known in the browser.
 */
export function useServedBalance(live: PortfolioSummaryState, activeAddress: string | undefined): ServedBalance | null {
  const served = useServedWallet();
  const switching = useAccountSwitchPending();
  const hydrated = useHydrated();
  const otherWallet = activeAddress !== undefined && activeAddress !== served?.address;
  const wallet = hydrated && !switching && !otherWallet && live.status === "loading" ? served : null;
  return useMemo(() => {
    if (!wallet) return null;
    const { address, portfolio } = wallet;
    if (walletUnpriced(portfolio)) return null;
    const { balances } = portfolio;
    // The live header's own figures, before the first live price: the 24-hour move is the whole wallet's, not the coins'.
    const state = liveSummary({ status: "ready", summary: shellPortfolioSummary(portfolio, new Map()) }, portfolio, new Map(), (type) => type);
    return {
      address,
      state,
      balances: balances ? { sui: balances.sui.atoms, usdc: balances.usdc.atoms } : null,
    };
  }, [wallet]);
}

/**
 * Keeps a press on the served balance until the account has answered (`ready`), then opens the wallet that was
 * pressed. For any other wallet, or nobody, the press is dropped.
 */
export function useServedPress(ready: boolean, activeAddress: string | undefined, open: () => void): (address: string) => void {
  const pressed = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || pressed.current === null) return;
    const same = pressed.current === activeAddress;
    pressed.current = null;
    if (same) open();
  }, [ready, activeAddress, open]);
  return (address) => { pressed.current = address; };
}
