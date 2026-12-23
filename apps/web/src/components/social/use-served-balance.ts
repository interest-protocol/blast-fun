"use client";

import { useMemo } from "react";

import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import type { QuickPay } from "#web/components/blast-ui/preset-prefs.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";

import { useServedWallet } from "./served-wallet";
import { useAccountSwitchPending } from "./use-header-account-state";
import { shellPortfolioSummary } from "./use-shell-portfolio";

export type ServedBalance = Readonly<{ state: PortfolioSummaryState; balances: Readonly<Record<QuickPay, string>> | null }>;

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
  const portfolio = hydrated && !switching && !otherWallet && live.status === "loading" ? served?.portfolio : undefined;
  return useMemo(() => {
    if (!portfolio) return null;
    const { balances } = portfolio;
    return {
      state: { status: "ready", summary: shellPortfolioSummary(portfolio, new Map()) },
      balances: balances ? { sui: balances.sui.atoms, usdc: balances.usdc.atoms } : null,
    };
  }, [portfolio]);
}
