"use client";

import clsx from "clsx";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";

import { DesktopPreset } from "#web/components/blast-ui/blocks/home/desktop/DesktopPreset.tsx";
import { keyShortcuts } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { BoltIcon } from "#web/components/blast-ui/Icons.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { KitPopoverTrigger, type KitPopoverTriggerProps } from "#web/components/blast-ui/kit/KitPopover.tsx";
import styles from "#web/components/blast-ui/PresetChip.module.css";
import { SLIPPAGE_CHOICES, type QuickPay } from "#web/components/blast-ui/preset-prefs.ts";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { compactFigure } from "#web/lib/market-format.ts";

import { quickPercentPresets } from "./app-home/phone-home-model";
import { presetHandlers } from "./preset-handlers.ts";
import { useHeaderAccountState } from "./use-header-account-state";

export const PAY_COIN = { sui: "SUI", usdc: "USDC" } as const;
export const PAY_DECIMALS: Readonly<Record<QuickPay, number>> = { sui: 9, usdc: 6 };
const slippageText = (bps: number) => String(bps / 100);

export type PayBalances = Readonly<Record<QuickPay, string>> | null;

/** The signing wallet's pay balances as the Preset shows them, even when its portfolio total is unavailable; null signed out. */
function usePayBalanceText(balances: PayBalances): Readonly<Record<PayCoin, string>> | null {
  const { amountsHidden } = useShellPrefs();
  if (useHeaderAccountState() !== "signed-in") return null;
  const balance = (coin: QuickPay) => amountsHidden ? HIDDEN_AMOUNT : compactFigure(balances?.[coin] ?? null, PAY_DECIMALS[coin]) ?? "";
  return { SUI: balance("sui"), USDC: balance("usdc") };
}

/**
 * Quick Buy Settings over the site's own preset: what one ⚡ press spends, wherever it is pressed.
 * It opens above `trigger` when that is what opened it, and below the account button otherwise.
 */
export function PresetPopover({ balances, trigger, payKey, ...shown }: Readonly<{
  balances: PayBalances;
  trigger: KitPopoverTriggerProps;
  payKey?: string;
  open: boolean;
  triggerId?: string;
  onOpenChange: (open: boolean) => void;
}>) {
  const { amountsHidden } = useShellPrefs();
  const payBalances = usePayBalanceText(balances);
  const [quick, setQuick] = usePresetPrefs();
  const change = presetHandlers(setQuick);
  return (
    <DesktopPreset
      amount={quick.amount || null} amountsHidden={amountsHidden} balances={payBalances}
      onAmount={change.onAmount} onPay={change.onPay} onSlippage={change.onSlippage}
      pay={PAY_COIN[quick.pay]} payKey={payKey} presets={quickPercentPresets(quick, balances?.[quick.pay])}
      slippage={slippageText(quick.slippageBps)} slippages={SLIPPAGE_CHOICES.map(slippageText)}
      dock={trigger} {...shown}
    />
  );
}

/** The button that says what one ⚡ press spends and opens the settings above itself. */
export function PresetChip({ trigger, presetKey, className, ...props }: Readonly<{ trigger: KitPopoverTriggerProps; presetKey?: string; className?: string; "data-guide-preset"?: "" }>) {
  const [quick] = usePresetPrefs();
  const { amountsHidden } = useShellPrefs();
  return <KitPopoverTrigger {...trigger} {...props} aria-keyshortcuts={presetKey && keyShortcuts(presetKey)}
    render={<DisclosureButton size="chip" className={clsx(styles.chip, className)} leadingIcon={<BoltIcon className={styles.bolt} />}>
      <span className={styles.label}>Buy preset</span> <b>{amountsHidden ? HIDDEN_AMOUNT : quick.amount} {PAY_COIN[quick.pay]}</b>
    </DisclosureButton>} />;
}
