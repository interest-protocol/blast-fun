"use client";

import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { shortAddress } from "@blast/core/web/format.ts";
import type { PortfolioSummary } from "#web/components/blast-ui/portfolio.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { SelectField } from "#web/components/blast-ui/TextField.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { setShellPref } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { useAccountWallets } from "../account-wallets";
import type { AccessTokenSource } from "../social-fetch";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { portfolioTrend, trendCaption } from "./portfolio-trend";
import { useSocialAccount } from "../use-social-account";
import { portfolioQuery, walletIdentityQuery } from "../queries";
import { figureText, todayChange } from "../portfolio/portfolio-model";
import { ClaimsLoadError } from "../portfolio/ClaimsLoadError";
import { PositionList } from "./PositionList";
import { useMarkedHoldings } from "./use-marked-holdings";
import styles from "./Profile.module.css";

const ValueHistory = lazy(() => import("./ValueHistory"));
const TrendPlot = lazy(() => import("./TrendPlot"));

function label(summary: PortfolioSummary, hidden: boolean) {
  const part = summary.total_usd === null && summary.unpriced_assets;
  const amount = figureText(part ? summary.known_value_usd ?? null : summary.total_usd, hidden, true);
  return <><span>{part ? "Priced subtotal" : "Portfolio value"}</span>{amount || "—"}</>;
}

function Allocation({ summary, active = false }: Readonly<{ summary: PortfolioSummary; active?: boolean }>) {
  const run = useShellActions();
  const pieces = summary.total_usd === null && summary.unpriced_assets ? summary.known_breakdown : summary.breakdown;
  const today = todayChange(summary.today, false);
  return <>
    {today ? <div className={styles.profilePair}>24h <b>{today.text}</b></div> : null}
    {summary.unpriced_assets ? <div className={styles.profilePair}>Assets without a price are excluded.</div> : null}
    {pieces ? <div className={styles.profilePair}>
      <span>Coins <b>{figureText(pieces.coins, false, true) || "—"}</b></span>
      <span>In presales <b>{figureText(pieces.committed, false, true) || "—"}</b></span>
      <span>To claim <b>{figureText(pieces.claimable, false, true) || "—"}</b></span>
    </div> : null}
    {summary.wallet ? <div className={styles.profilePair}>
      {(["sui", "usdc"] as const).map(key => {
        const coin = summary.wallet![key];
        const text = <>{coin.units.toLocaleString("en-US", { maximumFractionDigits: 9 })} {key.toUpperCase()} <b>{figureText(coin.usd, false, true)}</b></>;
        return active ? <KitButton key={key} size="sm" variant="text" onClick={() => run("openCoin", key)}>{text}</KitButton> : <span key={key}>{text}</span>;
      })}
    </div> : null}
  </>;
}

export function PublicBalance({ summary, snapshot }: Readonly<{ summary: PortfolioSummary; snapshot: SocialPortfolio }>) {
  const trend = portfolioTrend(snapshot);
  const caption = trend && trendCaption(trend);
  return <section aria-label="Public portfolio value">
    <div className={styles.profilePair}>{label(summary, false)}</div>
    {summary.unpriced_assets ? <div className={styles.profilePair}>Assets without a price are excluded.</div> : null}
    {trend && caption ? <>
      <div className={styles.profilePair}>{caption.label} {caption.value}</div>
      <div className={styles.balancePlot}><Suspense fallback={<PendingPanel label="Drawing value history" />}><TrendPlot trend={trend} /></Suspense></div>
    </> : null}
  </section>;
}

function combined(a: PortfolioSummary, b: PortfolioSummary) {
  const left = a.total_usd ?? a.known_value_usd;
  const right = b.total_usd ?? b.known_value_usd;
  const partial = a.total_usd === null || b.total_usd === null;
  return <div className={styles.profilePair}>
    <b>Both wallets · {partial ? "Priced subtotal" : "Total"}</b>
    {left === undefined || right === undefined ? "—" : figureText(left + right, false, true)}
  </div>;
}

function WalletComparison({ selected, scope, token, active }: Readonly<{
  selected: string;
  scope: string;
  token: AccessTokenSource;
  active?: PortfolioSummary;
}>) {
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
    <PositionList coins={coins} empty={<div className={styles.profilePair}>No other coins in this selection.</div>} />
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

function WalletDetails({ summary, address }: Readonly<{ summary: PortfolioSummary; address?: string }>) {
  const { active, linked, wallets, scope, selection, setPicked, source, separate, sessions, ready, error } = useWalletComparison(address);
  if (!ready) return <Allocation summary={summary} active />;
  return <>
    {error ? <ClaimsLoadError title="Other wallet unavailable" message={publicErrorMessage(error.error)} retry={() => void error.refetch()} /> : null}
    {wallets.length > 1 ? <div className={styles.profilePair}>
      <b>Compare balances · View only</b>
      <SelectField aria-label="Compare wallet balances" value={selection} onChange={event => setPicked(event.target.value)}>
        {wallets.map(wallet => <option key={wallet} value={wallet}>{wallet === active ? "Active · " : ""}{shortAddress(wallet)}</option>)}
        {linked.length > 1 ? <option value="all">All linked wallets</option> : null}
        {separate ? <option value="both">Both signed-in wallets</option> : null}
      </SelectField>
    </div> : null}
    {selection !== active ? <WalletComparison key={selection} {...source} active={selection === "both" ? summary : undefined} /> : <Allocation summary={summary} active />}
    <Suspense fallback={<PendingPanel label="Reading value history" />}><ValueHistory key={scope} scope={scope} token={sessions.activeToken} /></Suspense>
  </>;
}

export function ProfileBalance({ summary, hidden, address }: Readonly<{ summary: PortfolioSummary; hidden: boolean; address?: string }>) {
  const [open, setOpen] = useState(false);
  const run = useShellActions();
  return <details className={styles.breakdown} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{label(summary, hidden)}</summary>
    {open ? <>
      <div className={styles.profilePair}>
        <b>Active wallet</b>
        <KitButton size="sm" variant="text" onClick={() => setShellPref("amountsHidden", !hidden)}>{hidden ? "Show amounts" : "Hide amounts"}</KitButton>
        <KitButton size="sm" variant="line" onClick={() => run("openWithdraw")}>Withdraw</KitButton>
        <KitButton size="sm" variant="line" onClick={() => run("openDeposit")}>Deposit</KitButton>
      </div>
      {!hidden ? <WalletDetails summary={summary} address={address} /> : null}
    </> : null}
  </details>;
}
