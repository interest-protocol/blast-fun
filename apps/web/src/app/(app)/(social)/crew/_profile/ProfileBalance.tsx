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
import { ClaimsLoadError } from "#web/components/blast-ui/blocks/profile/ClaimsLoadError.tsx";
import { PositionList } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { useMarkedHoldings, usePositionPreferences } from "#web/components/social/profile/use-marked-holdings.ts";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";

const ValueHistory = lazy(() => import("./ValueHistory"));
const TrendPlot = lazy(() => import("#web/components/social/profile/TrendPlot.tsx"));

function label(summary: PortfolioSummary, hidden: boolean) {
  const amount = figureText(summary.total_usd, hidden, true);
  return <><span>{amount ? "Portfolio value" : "Portfolio"}</span>{amount}</>;
}

function Allocation({ summary }: Readonly<{ summary: PortfolioSummary }>) {
  const pieces = summary.breakdown ? heroFigures({ ...summary.breakdown, total: summary.total_usd }, false, true) : [];
  const today = todayChange(summary.today, false);
  return <>
    {today ? <div className={styles.profilePair}>24h <b>{today.text}</b></div> : null}
    {pieces.length ? <div className={styles.profilePair}>
      {pieces.map(piece => <span key={piece.key}>{piece.label} <b>{piece.value}</b></span>)}
    </div> : null}
    {summary.wallet ? <div className={styles.profilePair}>
      {(["sui", "usdc"] as const).map(key => {
        const coin = summary.wallet![key];
        const text = <>{coin.units.toLocaleString("en-US", { maximumFractionDigits: 9 })} {key.toUpperCase()} {coin.usd !== null ? <b>{figureText(coin.usd, false, true)}</b> : null}</>;
        return <span key={key}>{text}</span>;
      })}
    </div> : null}
  </>;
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

function combined(a: PortfolioSummary, b: PortfolioSummary) {
  if (a.total_usd === null || b.total_usd === null) return null;
  return <div className={styles.profilePair}>
    <b>Both wallets · Total</b>
    {figureText(a.total_usd + b.total_usd, false, true)}
  </div>;
}

function WalletComparison({ selected, scope, token, active }: Readonly<{
  selected: string;
  scope: string;
  token: AccessTokenSource;
  active?: PortfolioSummary;
}>) {
  const preferences = usePositionPreferences();
  const read = useQuery({
    ...portfolioQuery(token, scope, false, selected === "all" ? undefined : selected),
    refetchInterval: query => query.state.data?.wallet_sync?.status === "syncing" && !query.state.error ? 15_000 : false,
  }, useAppQueryClient());
  const data = read.data;
  const { summary, coins } = useMarkedHoldings(!read.isError && data?.wallet_sync?.status === "ready" && data.coins ? data : null);
  if (read.isPending || data?.wallet_sync?.status === "syncing" && !read.isError) return <PendingPanel label="Reading balances" />;
  if (!summary) return <ClaimsLoadError title="Balances unavailable" message={publicErrorMessage(read.error)} retry={() => void read.refetch()} />;
  return <section aria-label="Wallet comparison">
    {active ? <>{combined(active, summary)}<div className={styles.profilePair}>Active wallet</div><Allocation summary={active} /></> : null}
    <div className={styles.profilePair}>{selected !== "all" ? shortAddress(selected) : null}{label(summary, false)}</div>
    <Allocation summary={summary} />
    <PositionList {...preferences} coins={coins} empty={<div className={styles.profilePair}>No other coins in this selection.</div>} />
  </section>;
}

function compareSelection(picked: string, linked: string[], active: string, separate: string | null) {
  if (picked === "all" && linked.length > 1) return picked;
  if (separate && (picked === "both" || picked === separate)) return picked;
  return linked.includes(picked) ? picked : active;
}

function comparisonSource(sessions: ReturnType<typeof useAccountWallets>, scope: string, selection: string, separate: string | null) {
  if (separate && (selection === separate || selection === "both")) {
    return { selected: separate, token: sessions.otherToken, scope: sessions.otherScope };
  }
  return { selected: selection, token: sessions.activeToken, scope };
}

function useWalletComparison(address?: string) {
  const { account, status } = useSocialAccount();
  const sessions = useAccountWallets();
  const [picked, setPicked] = useState("");
  const linked = account?.wallets.map(item => item.address).sort() ?? [];
  const active = address && linked.includes(address) ? address : "";
  const ready = Boolean(active && status === "ready");
  const dual = ready && sessions.hasOther;
  const otherRead = useQuery({ ...walletIdentityQuery(sessions.otherScope, sessions.otherToken), enabled: dual }, useAppQueryClient());
  const other = dual && otherRead.isSuccess ? otherRead.data.address : null;
  const separate = other && !linked.includes(other) ? other : null;
  const wallets = separate ? [...linked, separate] : linked;
  const scope = sessions.activeScope + ":" + linked.join(",");
  const selection = compareSelection(picked, linked, active, separate);
  const source = comparisonSource(sessions, scope, selection, separate);
  return { active, linked, wallets, scope, selection, setPicked, source, separate, sessions, ready, error: dual && otherRead.isError ? otherRead : null };
}

function WalletDetails({ summary, address, hidden }: Readonly<{ summary: PortfolioSummary; address?: string; hidden: boolean }>) {
  const { active, linked, wallets, scope, selection, setPicked, source, separate, sessions, ready, error } = useWalletComparison(address);
  const amounts = <div className={styles.profilePair}>
    <KitButton size="sm" variant="text" onClick={() => setShellPref("amountsHidden", !hidden)}>{hidden ? "Show amounts" : "Hide amounts"}</KitButton>
  </div>;
  if (!ready || hidden) return amounts;
  return <>
    {amounts}
    {error ? <ClaimsLoadError title="Other wallet unavailable" message={publicErrorMessage(error.error)} retry={() => void error.refetch()} /> : null}
    {wallets.length > 1 ? <div className={styles.profilePair}>
      <b>Compare balances · View only</b>
      <SelectField aria-label="Compare wallet balances" value={selection} onChange={event => setPicked(event.target.value)}>
        {wallets.map(wallet => <option key={wallet} value={wallet}>{wallet === active ? "Active · " : ""}{shortAddress(wallet)}</option>)}
        {linked.length > 1 ? <option value="all">All linked wallets</option> : null}
        {separate ? <option value="both">Both signed-in wallets</option> : null}
      </SelectField>
    </div> : null}
    {selection !== active ? <WalletComparison key={selection} {...source} active={selection === "both" ? summary : undefined} /> : null}
    <Suspense fallback={<PendingPanel label="Reading value history" />}><ValueHistory key={scope} scope={scope} token={sessions.activeToken} /></Suspense>
  </>;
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
export function ProfileBalance({ summary, hidden, address }: Readonly<{ summary: PortfolioSummary | null; hidden: boolean; address: string }>) {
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
    </>}
    details={summary ? <WalletDetails summary={summary} address={address} hidden={hidden} /> : null}
  />;
}
