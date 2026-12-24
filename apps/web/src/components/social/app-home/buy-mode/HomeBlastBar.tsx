"use client";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";

import { BlastModeBar, type BlastModeBarProps } from "#web/components/blast-ui/blocks/home/desktop/BlastModeBar.tsx";
import { headerToken } from "#web/components/blast-ui/header-figures.ts";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { presetHandlers } from "../../preset-handlers.ts";
import type { QuickPay } from "../app-home-model";

/** Blast mode's bar on the Quick Buy setting itself, the one the header, the dock and every ⚡ use. */
export function HomeBlastBar({ balances, wallet = "", ...bar }: Omit<BlastModeBarProps, "amount" | "pay" | "onAmount" | "onPay" | "balances" | "wallet"> & Readonly<{
  wallet?: string;
  balances: Readonly<Record<QuickPay, string>> | null;
}>) {
  const [quick, setQuick] = usePresetPrefs();
  const { amountsHidden } = useShellPrefs();
  const { onAmount, onPay } = presetHandlers(setQuick);
  return <BlastModeBar {...bar} amount={quick.amount} onAmount={onAmount} onPay={onPay} pay={quick.pay === "sui" ? "SUI" : "USDC"} wallet={wallet}
    balances={{
      SUI: amountsHidden ? HIDDEN_AMOUNT : headerToken(balances?.sui, 9),
      USDC: amountsHidden ? HIDDEN_AMOUNT : headerToken(balances?.usdc, 6),
    }} />;
}
