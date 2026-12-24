"use client";

import { useCallback, useContext, useEffect, useState } from "react";
import { ProfileAnchor } from "#web/components/blast-ui/blocks/home/desktop/profile-anchor.ts";
import type { KitPopoverTriggerProps } from "#web/components/blast-ui/kit/KitPopover.tsx";

import { headerToken, headerWallet } from "#web/components/blast-ui/header-figures.ts";
import { useShellAction, useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { DesktopMoneySkeleton } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { DesktopBalance, DesktopServedBalance } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";
import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";

import { HomeWalletSwitcher } from "./AccountSwitchItems";
import { useAccountSwitchPending, useHeaderAccountState } from "./use-header-account-state";
import { useServedBalance, useServedPress } from "./use-served-balance";
import { PresetPopover, type PayBalances } from "./PresetPopover.tsx";
import { PAY_DECIMALS } from "./app-home/phone-home-model.ts";
import { useDesktopPrefs } from "./app-home/desktop/desktop-prefs.ts";
import type { usePortfolio } from "./app-home/portfolio";
import { closeWallet, openWallet, useWallet, warmWallet, WalletHost } from "./app-home/wallet";

/** The portfolio drawer's money pages: the open one, and a wallet host of their own to draw its panel. */
function useDrawerPages(open: boolean) {
  const wallet = useWallet();
  // Only Home keeps a wallet host mounted, so elsewhere nothing has asked for the pages' code yet.
  useEffect(() => {
    if (open) warmWallet();
  }, [open]);
  return {
    page: wallet.place === "drawer" && wallet.view !== "wallet" ? wallet.view : null,
    onPage: (next: WalletTab | null) => (next ? openWallet(next, "drawer") : closeWallet("drawer")),
    // `live` goes false the moment Back is pressed, so a counting Undo stands down there and not
    // when the slide ends; the panel stays drawn for its way out.
    pageBody: (live: boolean) => <WalletHost active={open && live} frame="desktop" place="drawer" />,
  };
}

const payTokens = (balances: PayBalances): Readonly<Record<PayCoin, string>> => ({
  SUI: headerToken(balances?.sui, PAY_DECIMALS.sui),
  USDC: headerToken(balances?.usdc, PAY_DECIMALS.usdc),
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
  /** Home's hotkey letters while Home is mounted; elsewhere the pills carry no letter. */
  keys?: Readonly<{ pay?: string; portfolio?: string }>;
  balances: PayBalances;
  portfolio: Pick<ReturnType<typeof usePortfolio>, "activeWallet" | "desktop" | "setOpen" | "state">;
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
  const pages = useDrawerPages(!loading && desktop?.open === true);
  const profile = useContext(ProfileAnchor);
  const [preset, setPreset] = useState<{ open: boolean; triggerId?: string }>({ open: false });
  // Without an explicit account trigger, Base UI associates the popup with the dock by default.
  useShellAction("openQuickBuy", () => {
    if (signedIn && !switching) setPreset({ open: true, triggerId: profile?.current?.id });
  });
  if (accountState === "guest" || accountState === "guest-pending") return null;
  const presetPop = <PresetPopover balances={balances} payKey={keys?.pay} trigger={presetTrigger} {...preset}
    onOpenChange={(open) => setPreset({ open, triggerId: open ? presetTrigger.id : preset.triggerId })} />;
  if (loading) return <><DesktopMoneySkeleton balance={served} switching={switching} />{presetPop}</>;
  const tokens = amountsHidden ? null : payTokens(balances);
  const drawer = desktop ? {
    ...desktop, hotkey: keys?.portfolio, swapHotkey,
    onSwap: (key: string) => run("openHomeSwap", key), onSwapKey: () => run("openSwapByKey"), ...pages,
  } : null;
  return <>
    <DesktopBalance header={headerWallet(state, amountsHidden)} tokens={tokens} onWallet={() => openWallet("deposit")} portfolio={drawer} />
    {presetPop}
    <HomeWalletSwitcher activeWallet={activeWallet} />
  </>;
}
