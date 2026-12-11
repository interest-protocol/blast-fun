"use client";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";

import { DesktopBalance } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import { DesktopPreset } from "#web/components/blast-ui/blocks/home/desktop/DesktopPreset.tsx";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";
import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { withPresetPay, withPresetQuick } from "#web/components/blast-ui/preset-prefs.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { compactFigure } from "#web/lib/market-format.ts";

import type { PresetStore } from "#web/components/blast-ui/use-preset-prefs.tsx";

import { SLIPPAGE_CHOICES, type QuickPay } from "./app-home/app-home-model";
import { quickPercentPresets } from "./app-home/phone-home-model";
import type { usePortfolio } from "./app-home/portfolio";
import { closeWallet, openWallet, useWallet, WalletHost } from "./app-home/wallet";

const PAY_COIN = { sui: "SUI", usdc: "USDC" } as const;
const PAY_DECIMALS: Readonly<Record<QuickPay, number>> = { sui: 9, usdc: 6 };
const slippageText = (bps: number) => String(bps / 100);

/** The portfolio drawer's money pages: the open one, and a wallet host of their own to draw its panel. */
function useDrawerPages(open: boolean) {
  const wallet = useWallet();
  return {
    page: wallet.place === "drawer" && wallet.view !== "wallet" ? wallet.view : null,
    onPage: (next: WalletTab | null) => (next ? openWallet(next, "drawer") : closeWallet("drawer")),
    // `live` goes false the moment Back is pressed, so a counting Undo stands down there and not
    // when the slide ends; the panel stays drawn for its way out.
    pageBody: (live: boolean) => <WalletHost active={open && live} frame="desktop" place="drawer" />,
  };
}

/** The signing wallet's pay balances as the Preset shows them, even when its portfolio total is unavailable; null signed out. */
function usePayBalanceText(signedIn: boolean, balances: Readonly<Record<QuickPay, string>> | null): Readonly<Record<PayCoin, string>> | null {
  const { amountsHidden } = useShellPrefs();
  if (!signedIn) return null;
  const balance = (coin: QuickPay) => amountsHidden ? HIDDEN_AMOUNT : compactFigure(balances?.[coin] ?? null, PAY_DECIMALS[coin]) ?? "";
  return { SUI: balance("sui"), USDC: balance("usdc") };
}

/**
 * What the Preset's three controls do to the shell's preset.
 *
 * Each one asks for a change against the prefs as they are when it lands, never against the copy this
 * render closed over. Two changes in one press therefore both hold, and a write that raced another
 * tab's is applied to theirs rather than silently undoing it. Passing a finished value instead of a
 * change is the fault the preset's own tests were written for, so these are exported and tested
 * together rather than left inline.
 */
export function presetHandlers(setQuick: PresetStore[1]) {
  return {
    onAmount: (amount: string) => setQuick((now) => withPresetQuick(now, { ...now, amount })),
    onPay: (coin: PayCoin) => setQuick((now) => withPresetPay(now, coin === "SUI" ? "sui" : "usdc")),
    onSlippage: (text: string) => setQuick((now) => withPresetQuick(now, { ...now, slippageBps: Math.round(Number(text) * 100) })),
  };
}

/**
 * The header's money: your balance pill, which opens the portfolio drawer (its Deposit, Withdraw and Bridge
 * open as pages inside it, drawn by a wallet host of their own), then the ⚡ Preset. A guest sees the Preset only.
 *
 * This is the shell's, not Home's. It reads the preset from shell state, so the figures it shows and the
 * figures ⚡ spends are the same ones on every page, and switching page cannot quietly change them.
 */
export function ShellHeaderMoney({ keys, balances, desktop, loading, signedIn, walletReady, onCashSwap, preset }: Readonly<{
  /** Home's hotkey letters while Home is mounted; elsewhere the pills carry no letter. */
  keys?: Readonly<{ pay?: string; portfolio?: string }>;
  balances: Readonly<Record<QuickPay, string>> | null;
  desktop: ReturnType<typeof usePortfolio>["desktop"];
  loading: boolean;
  signedIn: boolean;
  walletReady: boolean;
  onCashSwap: (key: string) => void;
  preset: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void }>;
}>) {
  const { amountsHidden } = useShellPrefs();
  const payBalances = usePayBalanceText(walletReady, balances);
  const pages = useDrawerPages(walletReady && desktop?.open === true);
  const [quick, setQuick] = usePresetPrefs();
  const change = presetHandlers(setQuick);
  const presetPop = (
    <DesktopPreset
      amount={quick.amount || null} amountsHidden={amountsHidden} balances={payBalances}
      onAmount={change.onAmount} onPay={change.onPay} onSlippage={change.onSlippage}
      pay={PAY_COIN[quick.pay]} payKey={keys?.pay} presets={quickPercentPresets(quick.pay, balances?.[quick.pay])}
      slippage={slippageText(quick.slippageBps)} slippages={SLIPPAGE_CHOICES.map(slippageText)}
      {...preset}
    />
  );
  if (!signedIn) return presetPop;
  const portfolio = walletReady && desktop ? { ...desktop, hotkey: keys?.portfolio, onSwap: onCashSwap, ...pages } : null;
  return <>
    <DesktopBalance loading={!walletReady || loading} onWallet={() => openWallet("deposit")} portfolio={portfolio} />
    {presetPop}
  </>;
}
