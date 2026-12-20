"use client";

import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import type { Menu } from "@base-ui/react/menu";
import { useRef, useState, type ReactNode } from "react";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { withPresetPay, withPresetQuick } from "#web/components/blast-ui/preset-prefs.ts";
import { DEFAULT_QUICK_AMOUNT, quickAmountOf } from "./app-home-model";
import { phoneWallet, quickBuySheetView } from "./phone-home-model";
import { ServiceStatusButton, useServiceHealth } from "#web/components/blast-ui/ServiceStatus.tsx";
import type { PriceStatus } from "#web/components/blast-ui/service-status.ts";
import { PhoneHeader } from "#web/components/blast-ui/blocks/home/phone/PhoneHeader.tsx";
import { PhoneProfileMenu } from "#web/components/blast-ui/blocks/home/phone/PhoneProfileMenu.tsx";
import { useViewerAvatar } from "./use-viewer-avatar.ts";
import { PhoneQuickBuySheet } from "#web/components/blast-ui/blocks/home/phone/PhoneQuickBuySheet.tsx";
import { PhoneTabBar } from "#web/components/blast-ui/blocks/home/phone/PhoneTabBar.tsx";
import { isQuickAmount } from "#web/components/blast-ui/blocks/home/quick-preset.ts";
import { HOME_PATH, LAUNCH_PATH, NOTIFICATIONS_PATH, profilePath } from "#web/components/blast-ui/nav.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import { useShellAction, useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { useUnreadNotifications } from "../notifications/use-unread-notifications";
import { useSocialAccount } from "../use-social-account";
import { useWarmProfile } from "../use-warm-profile";
import { useOpenSignIn, useSocialViewer } from "../SignInGate";
import { shellWallet } from "../use-shell-portfolio";
import { useAccountSwitchPending, useHeaderAccountState } from "../use-header-account-state";
import { HomeWalletSwitcher } from "../AccountSwitchItems";
import { useHomeTradingPortfolio, useHomeHeaderWallet } from "./use-trading-portfolio";
import { openWallet, useWalletSheetOpen } from "./wallet/index.ts";
import styles from "./PhoneHome.module.css";

function useAccountRetry(viewer: ReturnType<typeof useSocialViewer>) {
  const account = useSocialAccount();
  const retry = viewer.signedIn && !viewer.sessionPending && !viewer.signingOut && account.status === "error";
  return retry ? account.refresh : undefined;
}

/** Home lends its live figures and lane pill. All pages use the same controls. */
export function PhoneFrame({ current, ticker, priceStatus, onSwap, portfolio, pill, children }: Readonly<{
  current: "home" | "launch" | null;
  ticker?: ReactNode;
  priceStatus?: PriceStatus;
  onSwap: () => void;
  portfolio: PortfolioSummaryState;
  pill?: ReactNode;
  children?: ReactNode;
}>) {
  const { lead } = useHeaderExtras();
  const service = useServiceHealth(priceStatus);
  const viewer = useSocialViewer();
  const warmProfile = useWarmProfile();
  const profile = useRef<Menu.Root.Actions>(null);
  const avatar = useViewerAvatar();
  const { wallet: activeWallet, pending: walletPending } = useHomeHeaderWallet();
  const accountState = useHeaderAccountState(walletPending || (viewer.signedIn && portfolio.status === "loading"));
  const switchingWallet = useAccountSwitchPending();
  const retry = useAccountRetry(viewer);
  const run = useShellActions();
  const { amountsHidden } = useShellPrefs();
  const walletOpen = useWalletSheetOpen();
  const wallet = accountState === "signed-in" ? phoneWallet(portfolio, amountsHidden) : null;
  const showWallet = () => { if (!switchingWallet) openWallet(); };
  const unread = useUnreadNotifications().count > 0;
  const [over, setOver] = useState<HTMLDivElement | null>(null);
  const signIn = useOpenSignIn();
  return <>
    <PhoneHeader
      lead={lead} ticker={ticker}
      onRetryAccount={retry}
      status={current === "home" ? <>
        <span className="sr-only" role="status">{priceStatus === "Recovered" ? "Prices live" : service.warning}</span>
        <ServiceStatusButton mobile status={service} />
      </> : <ServiceStatusButton corner status={service} />}
      homeHref={HOME_PATH} onSignIn={signIn} onWallet={showWallet}
      accountState={accountState} switchingWallet={switchingWallet}
      walletSwitcher={<HomeWalletSwitcher activeWallet={activeWallet} />}
      wallet={wallet} walletOpen={walletOpen}
    />
    {children}
    <div className={styles.over} ref={setOver}>
      {pill}
      <PhoneTabBar
        current={current} homeHref={HOME_PATH} launchHref={LAUNCH_PATH} onSearch={() => run("openSearch")} onSwap={onSwap} searchHref={HOME_PATH}
        profile={<PhoneProfileMenu
          service={service}
          actionsRef={profile}
          wallets={ticker ? <HomeWalletSwitcher activeWallet={activeWallet} closeProfile={() => profile.current?.close()} /> : null}
          portfolio={ticker && wallet ? { wallet, onWallet: showWallet } : undefined}
          container={over} notificationsHref={NOTIFICATIONS_PATH} unread={unread}
          onOpenChange={(open) => { if (open) warmProfile(); }}
          onQuickBuySettings={() => run("openQuickBuy")}
          onSignIn={accountState === "guest" ? signIn : undefined}
          viewer={avatar.viewer} avatar={avatar.src} avatarCard={avatar.card}
          pending={accountState === "loading" || accountState === "guest-pending"} switchingWallet={switchingWallet}
          profileHref={viewer.callsign ? profilePath(viewer.callsign) : undefined}
        />}
      />
    </div>
  </>;
}

const PAY_OF = { SUI: "sui", USDC: "usdc" } as const;

/**
 * The footer amount opens the Quick Buy sheet. It sets
 * the amount and pay coin every ⚡ spends, saved in Home's quick-buy choice the desktop dock also
 * uses. A good amount saves as it is typed; closing with none keeps the last good one.
 */
export function QuickBuySheet() {
  const [quick, setPreset] = usePresetPrefs();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(quick.amount);
  const { amountsHidden } = useShellPrefs();
  const tradingPortfolio = useHomeTradingPortfolio();
  const atoms = tradingPortfolio?.balances ? { sui: tradingPortfolio.balances.sui.atoms, usdc: tradingPortfolio.balances.usdc.atoms } : null;
  const { pay } = quick;
  useShellAction("openQuickBuy", () => {
    setDraft(quick.amount);
    setOpen(true);
  });
  const wallet = tradingPortfolio ? shellWallet(tradingPortfolio) ?? null : null;
  const view = quickBuySheetView(draft, pay, wallet, atoms);
  const coin = pay === "sui" ? "SUI" : "USDC";
  const onAmount = (typed: string) => {
    const amount = quickAmountOf(typed).replace(/[^0-9.]/g, "");
    setDraft(amount);
    if (isQuickAmount(amount)) setPreset((now) => withPresetQuick(now, { ...now, amount }));
  };
  const onCoin = (next: "SUI" | "USDC") => {
    const to = PAY_OF[next];
    if (to === pay) return;
    setPreset((now) => withPresetPay(now, to));
    setDraft(quick.amounts?.[to] ?? DEFAULT_QUICK_AMOUNT[to]);
  };
  return <PhoneQuickBuySheet
    {...view}
    amount={draft}
    amountsHidden={amountsHidden}
    balances={amountsHidden ? { SUI: view.balances.SUI && HIDDEN_AMOUNT, USDC: view.balances.USDC && HIDDEN_AMOUNT } : view.balances}
    coin={coin}
    onAmount={onAmount}
    onCoin={onCoin}
    onOpenChange={(next) => {
      setOpen(next);
      if (!next) setDraft(quick.amount);
    }}
    open={open}
    receipt={amountsHidden ? null : view.receipt}
  />;
}
