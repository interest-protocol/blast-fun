"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { shortAddress } from "@blast/core/web/format.ts";
import type { PortfolioSummary } from "#web/components/blast-ui/portfolio.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { setShellPref } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { useAccountWallets } from "#web/components/social/account-wallets.ts";
import type { AccessTokenSource } from "#web/components/social/social-fetch.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { portfolioTrend, trendCaption } from "#web/components/social/profile/portfolio-trend.ts";
import { useSocialAccount } from "#web/components/social/use-social-account.ts";
import { portfolioQuery, walletIdentityQuery } from "#web/components/social/queries.ts";
import { figureText, heroFigures, todayChange } from "#web/components/social/portfolio/portfolio-model.ts";
import { balanceFigures } from "#web/components/social/app-home/desktop/desktop-home-model.ts";
import { ActiveWalletCard, type PortfolioVisibility, type WalletHolding } from "#web/components/blast-ui/blocks/profile/ActiveWalletCard.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useSettingsRecord } from "#web/components/social/settings/use-settings-record.ts";
import { useSettingsSaver } from "#web/components/social/settings/use-settings-saver.ts";
import { AssetResults } from "#web/components/blast-ui/blocks/profile/AssetResults.tsx";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { Loadable } from "#web/components/social/profile/use-profile-data.ts";
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { PositionList } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { useMarkedHoldings, usePositionPreferences } from "#web/components/social/profile/use-marked-holdings.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";

const TrendPlot = lazy(() => import("#web/components/social/profile/TrendPlot.tsx"));

function label(summary: PortfolioSummary, hidden: boolean) {
  const amount = figureText(summary.total_usd, hidden, true);
  return <><span>{amount ? "Portfolio value" : "Portfolio"}</span>{amount}</>;
}


export function PublicBalance({ summary, snapshot }: Readonly<{ summary: PortfolioSummary; snapshot: SocialPortfolio }>) {
  const trend = portfolioTrend(snapshot);
  const caption = trend && trendCaption(trend);
  if (summary.total_usd === null && !caption) return null;
  return <section aria-label="Public portfolio value">
    {summary.total_usd !== null ? <div className={styles.profilePair}>{label(summary, false)}</div> : null}
    {trend && caption ? <>
      <div className={styles.profilePair}>{caption.label} {caption.value}</div>
      <div className={styles.balancePlot}><Suspense fallback={<PendingPanel label="Drawing value history" />}><TrendPlot trend={trend} /></Suspense></div>
    </> : null}
  </section>;
}


/** SUI and USDC first (what you can spend), then what the rest is worth. */
function walletHoldings(summary: PortfolioSummary | null, hidden: boolean): WalletHolding[] {
  if (!summary) return [];
  const coins: WalletHolding[] = summary.wallet ? (["sui", "usdc"] as const).map(key => {
    const coin = summary.wallet![key];
    const symbol = key.toUpperCase();
    return { key, label: symbol, amount: hidden ? undefined : `${coin.units.toLocaleString("en-US", { maximumFractionDigits: 4 })}\u00a0${symbol}`, value: coin.usd === null ? null : figureText(coin.usd, hidden, true) };
  }) : [];
  const parts = summary.known_breakdown ?? summary.breakdown;
  if (!parts) return coins;
  // The breakdown's coins include SUI and USDC, listed above: "Coins" is the rest. Empty presale and claim pieces say nothing.
  const pay = summary.wallet ? (summary.wallet.sui.usd ?? 0) + (summary.wallet.usdc.usd ?? 0) : 0;
  const rest = { ...parts, coins: parts.coins === null ? null : Math.max(0, parts.coins - pay), total: summary.total_usd };
  const pieces = heroFigures(rest, hidden, true).filter(piece => piece.key === "coins" || (piece.key === "presales" ? parts.committed : parts.claimable));
  return [...coins, ...pieces.map(piece => ({ key: piece.key, label: piece.label, value: piece.value }))];
}

/** The Settings "Public portfolio" switch, on the portfolio it controls; saved the same way and shared through the same cache. */
function usePortfolioVisibility(): PortfolioVisibility {
  const viewer = useSocialViewer();
  const { account } = useSocialAccount();
  const toast = useToast();
  const client = useAppQueryClient();
  const accountId = viewer.signedIn ? account?.account_id ?? null : null;
  const { current, setStored } = useSettingsRecord(client, accountId, viewer.getAccessToken);
  const saver = useSettingsSaver({
    accountId,
    stored: current?.status === "ready" ? current.settings : null,
    getAccessToken: viewer.getAccessToken,
    onStored: setStored,
    onFailed: message => toast(message),
  });
  const shown = saver.shown;
  return {
    on: shown ? shown.public_portfolio : null,
    busy: saver.saving,
    locked: shown?.privacy === "private",
    onChange: on => saver.change({ patch: { public_portfolio: on } }),
  };
}

/**
 * The owner's active wallet, first on the Portfolio tab: its value, the address, Deposit and
 * Withdraw, then what it holds. Comparing wallets, value history and Hide amounts fold away.
 */
/** PnL by coin beside Withdraw and Deposit, once the lifetime record has coins. */
function coinResults(pnl: Loadable<SocialPnl> | undefined, callsign: string | undefined, hidden: boolean) {
  if (hidden || pnl?.status !== "ready") return null;
  const value = pnl.value;
  return value.wallet_sync.status === "ready" && value.assets.length
    ? <AssetResults assets={value.assets} complete={value.history_complete} owner={callsign} /> : null;
}

export function ProfileBalance({ summary, hidden, address, pnl, callsign }: Readonly<{
  summary: PortfolioSummary | null; hidden: boolean; address: string; pnl?: Loadable<SocialPnl>; callsign?: string;
}>) {
  const run = useShellActions();
  const figures = summary ? balanceFigures({ status: "ready", summary }, hidden) : null;
  const today = summary && !hidden ? todayChange(summary.today, false, true) : null;
  const visibility = usePortfolioVisibility();
  return <ActiveWalletCard
    visibility={visibility}
    address={address}
    value={figures?.total ?? null}
    approx={!!figures?.hasUnpricedAssets}
    today={today}
    holdings={walletHoldings(summary, hidden)}
    actions={<>
      <KitButton className={toolbar.action} size="sm" variant="line" onClick={() => run("openWithdraw")}>Withdraw</KitButton>
      <KitButton className={toolbar.action} size="sm" onClick={() => run("openDeposit")}>Deposit</KitButton>
      {coinResults(pnl, callsign, hidden)}
    </>}
    hidden={hidden}
    onHide={() => setShellPref("amountsHidden", !hidden)}
  />;
}
