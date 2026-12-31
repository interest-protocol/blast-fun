"use client";

import { useCallback, useContext, useEffect, useState } from "react";
import { ProfileAnchor } from "#web/components/blast-ui/blocks/home/desktop/profile-anchor.ts";
import type { KitPopoverTriggerProps } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";

import { headerToken, headerWallet } from "#web/components/blast-ui/header-figures.ts";
import { useShellAction, useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { DesktopMoney } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { DesktopBalance, DesktopServedBalance } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import { DesktopPreset } from "#web/components/blast-ui/blocks/home/desktop/DesktopPreset.tsx";
import { quickPayCoin, type PayCoin } from "#web/components/blast-ui/coin-brand.ts";
import type { WalletPage } from "#web/components/blast-ui/blocks/home/wallet/wallet-tab.ts";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { compactFigure } from "#web/lib/market-format.ts";

import { HomeWalletSwitcher } from "./AccountSwitchItems";
import { useAccountSwitchPending, useHeaderAccountState } from "./use-header-account-state";
import { useServedBalance, useServedPress } from "./use-served-balance";
import { SLIPPAGE_CHOICES, type QuickPay } from "#web/components/blast-ui/preset-prefs.ts";
import { presetHandlers } from "./preset-handlers.ts";
import { quickPercentPresets } from "./app-home/phone-home-model";
import { useDesktopPrefs } from "./app-home/desktop/desktop-prefs.ts";
import type { usePortfolio } from "./app-home/portfolio";
import type { SellAllSource } from "./app-home/portfolio/sell-all-model.ts";
import { warmSellAll } from "./app-home/portfolio/sell-all-code.ts";
import { SellAllPage } from "./app-home/portfolio/SellAllPage.tsx";
import { closeWallet, openWallet, useWallet, warmWallet, WalletHost } from "./app-home/wallet";

const slippageText = (bps: number) => String(bps / 100);

/** The portfolio drawer's pages: the open one, and its panel: Sell all, or the wallet's from a host of their own. */
function useDrawerPages(open: boolean, sellAll: SellAllSource | null, setOpen: (open: boolean) => void) {
  const wallet = useWallet();
  // Only Home keeps a wallet host mounted, so elsewhere nothing has asked for the pages' code yet.
  useEffect(() => {
    if (!open) return;
    warmWallet();
    warmSellAll();
  }, [open]);
  const page = wallet.place === "drawer" && wallet.view !== "wallet" ? wallet.view : null;
  return {
    page,
    onPage: (next: WalletPage | null) => (next ? openWallet(next, "drawer") : closeWallet("drawer")),
    // `live` goes false the moment Back is pressed, so a counting Undo stands down there and not
    // when the slide ends; the panel stays drawn for its way out.
    pageBody: (live: boolean, back: () => void) => page === "sell-all"
      ? <SellAllPage live={open && live} onBack={back} onOpenCoin={() => setOpen(false)} source={sellAll} />
      : <WalletHost active={open && live} frame="desktop" place="drawer" />,
  };
}

/** The signing wallet's pay balances as the Preset shows them, even when its portfolio total is unavailable; null signed out. */
function usePayBalanceText(signedIn: boolean, balances: Readonly<Record<QuickPay, string>> | null): Readonly<Record<PayCoin, string>> | null {
  const { amountsHidden } = useShellPrefs();
  if (!signedIn) return null;
  const balance = (coin: QuickPay) => amountsHidden ? HIDDEN_AMOUNT : compactFigure(balances?.[coin] ?? null, quickPayCoin(coin).decimals) ?? "";
  return { SUI: balance("sui"), USDC: balance("usdc") };
}

const payTokens = (balances: Readonly<Record<QuickPay, string>> | null): Readonly<Record<PayCoin, string>> => ({
  SUI: headerToken(balances?.sui, quickPayCoin("sui").decimals),
  USDC: headerToken(balances?.usdc, quickPayCoin("usdc").decimals),
});

/** The balance that came with the page, until the wallet's own is in. A press on it opens the drawer once that can open. */
function useServedPill(portfolio: Pick<ReturnType<typeof usePortfolio>, "activeWallet" | "desktop" | "setOpen" | "state">, loading: boolean, hidden: boolean) {
  const { desktop, setOpen } = portfolio;
  const address = portfolio.activeWallet?.address;
  const served = useServedBalance(portfolio.state, address);
  const press = useServedPress(!loading, address, useCallback(() => { if (desktop) setOpen(true); }, [desktop, setOpen]));
  if (!served) return undefined;
  const header = headerWallet(served.state, hidden);
  return header.value === null ? undefined
    : <DesktopServedBalance header={header} onOpen={() => press(served.address)} tokens={hidden ? null : payTokens(served.balances)} />;
}

/**
 * The header's money: your balance pill, which opens the portfolio drawer (its Deposit, Withdraw and Bridge
 * open as pages inside it, drawn by a wallet host of their own), with Quick Buy Settings anchored to the profile.
 *
 * This is the shell's, not Home's. It reads the preset from shell state, so the figures it shows and the
 * figures ⚡ spends are the same ones on every page, and switching page cannot quietly change them.
 */
export function ShellHeaderMoney({ keys, balances, portfolio, presetTrigger }: Readonly<{
  /** The keys that open these here: Home hears both, every other page the portfolio's. */
  keys?: Readonly<{ pay?: string; portfolio?: string }>;
  balances: Readonly<Record<QuickPay, string>> | null;
  portfolio: Pick<ReturnType<typeof usePortfolio>, "activeWallet" | "desktop" | "sellAll" | "setOpen" | "state">;
  presetTrigger: KitPopoverTriggerProps;
}>) {
  const run = useShellActions();
  const swapHotkey = useDesktopPrefs().keys.actions.swap;
  const { amountsHidden } = useShellPrefs();
  const accountState = useHeaderAccountState();
  const signedIn = accountState === "signed-in";
  // Read the lock here too. Home publishes this node in an effect, one paint after a switch.
  const switching = useAccountSwitchPending();
  const { desktop, state, activeWallet } = portfolio;
  const loading = switching || accountState === "loading" || accountState === "guest-pending" || (signedIn && state.status === "loading");
  const served = useServedPill(portfolio, loading, amountsHidden);
  const payBalances = usePayBalanceText(signedIn, balances);
  const pages = useDrawerPages(!loading && desktop?.open === true, portfolio.sellAll, portfolio.setOpen);
  const [quick, setQuick] = usePresetPrefs();
  const profile = useContext(ProfileAnchor);
  const [preset, setPreset] = useState<{ open: boolean; triggerId?: string }>({ open: false });
  // Without an explicit account trigger, Base UI associates the popup with the dock by default.
  useShellAction("openQuickBuy", () => {
    if (signedIn && !switching) setPreset({ open: true, triggerId: profile?.current?.id });
  });
  if (accountState === "guest" || accountState === "guest-pending") return null;
  const change = presetHandlers(setQuick);
  const presetPop = (
    <DesktopPreset
      amount={quick.amount || null} amountsHidden={amountsHidden} balances={payBalances}
      onAmount={change.onAmount} onPay={change.onPay} onSlippage={change.onSlippage}
      pay={quickPayCoin(quick.pay).symbol} payKey={keys?.pay} presets={quickPercentPresets(quick, balances?.[quick.pay])}
      slippage={slippageText(quick.slippageBps)} slippages={SLIPPAGE_CHOICES.map(slippageText)}
      dock={presetTrigger} {...preset}
      onOpenChange={(open) => setPreset({ open, triggerId: open ? presetTrigger.id : preset.triggerId })}
    />
  );
  const tokens = amountsHidden ? null : payTokens(balances);
  const drawer = desktop ? {
    ...desktop, hotkey: keys?.portfolio, swapHotkey,
    onSwap: (key: string) => run("openHomeSwap", key), onSwapKey: () => run("openSwapByKey"), ...pages,
  } : null;
  return <DesktopMoney switching={switching}
    balance={loading ? served
      : <DesktopBalance header={headerWallet(state, amountsHidden)} tokens={tokens} onWallet={() => openWallet("deposit")} portfolio={drawer} />}
    wallet={loading ? null : <HomeWalletSwitcher activeWallet={activeWallet} />}>
    {presetPop}
  </DesktopMoney>;
}
