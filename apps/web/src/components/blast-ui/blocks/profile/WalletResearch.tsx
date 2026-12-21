"use client";

import { Suspense, use, useState, useTransition } from "react";
import { shortAddress } from "@blast/core/web/format.ts";
import { PnlCardDialog } from "./pnl-card-dialog.ts";
import type { PnlCard } from "./pnl-card.ts";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { IntentLink } from "../../NavigationLink.tsx";
import { EmptyState } from "../../EmptyState.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { CoinMark } from "../../CoinMark.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "../../Skeleton.tsx";
import toolbar from "../../kit/Toolbar.module.css";
import { KitButton } from "../../kit/KitButton.tsx";
import { receiptDay, utc } from "./wallet-research.ts";
import { canCreatePnlCard, pnlFigure, pricedTotals, skipNote } from "./pnl-model.ts";
import { BoardAction } from "../../kit/BoardAction.tsx";
import { PresaleHeader } from "./PresaleRows.tsx";
import list from "./HistoryRow.module.css";
import { EmptyActivity, ProfileListNote } from "./ProfileBoard.tsx";
import styles from "./WalletResearch.module.css";

const periods = [{ value: "1w", label: "7D" }, { value: "1m", label: "30D" }, { value: "all", label: "All" }] as const;
export type ResearchPeriod = (typeof periods)[number]["value"];

function Figure({ value }: Readonly<{ value?: string | null }>) {
  const figure = pnlFigure(value ?? null);
  return <b data-tone={figure.tone}>{figure.text}</b>;
}

export function WalletChart({ daily, start }: Readonly<{ daily: readonly (string | null)[]; start: number }>) {
  const known = daily.flatMap(value => value === null ? [] : [Number(value)]);
  if (known.length < 2) return <div className={styles.chart}><span className={styles.chartNote}>Daily PnL unavailable</span></div>;
  const high = Math.max(0, ...known);
  const low = Math.min(0, ...known);
  const x = (index: number) => index * 300 / (daily.length - 1);
  const y = (value: number) => high === low ? 32 : 4 + 56 * (high - value) / (high - low);
  const path = daily.map((value, i) => value === null ? "" : (daily[i - 1] == null ? "M" : "L") + x(i) + " " + y(Number(value))).join(" ");
  const last = daily.at(-1);
  const tone = last == null ? undefined : pnlFigure(last).tone;
  return <div className={styles.chart} data-tone={tone}>
    <svg role="img" aria-label="Daily cumulative Blast PnL in USD" viewBox="0 0 300 64" preserveAspectRatio="none">
      <path d={`M0 ${y(0)} H300`} stroke="var(--muted)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
      <path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      {daily.map((value, i) => value === null ? null :
        <circle key={start + i * 86_400_000} cx={x(i)} cy={y(Number(value))} r={i === daily.length - 1 ? 2 : 1} fill="currentColor">
          <title>{utc(start + i * 86_400_000) + " · " + pnlFigure(value).text}</title>
        </circle>)}
    </svg>
    {daily.includes(null) && <span className={styles.chartNote}>Gaps in daily PnL</span>}
  </div>;
}

type RecordProps = Readonly<{
  period: ResearchPeriod;
  address?: string;
  change: (period: ResearchPeriod) => void;
  pnl?: Omit<SocialPnl, "period">;
  daily?: readonly (string | null)[];
  start?: number | null;
  hidden: boolean;
  failed: boolean;
  retry: () => void;
}>;

function coverage(pnl: Omit<SocialPnl, "period">) {
  if (pnl.wallet_sync.status === "syncing") return "Updating history";
  if (pnl.wallet_sync.status === "stale") return "History delayed";
  if (!pnl.history_complete) return "Partial history";
  if (!pnl.assets.length) return "No tracked positions";
  return pnl.totals.total_usd === null ? "Missing cost or price" : "Indexed Blast coins only";
}

function readyTotals(pnl: RecordProps["pnl"]) {
  if (!pnl?.history_complete || pnl.wallet_sync.status !== "ready" || !pnl.assets.length) return null;
  return pnl.totals;
}

export function WalletFiguresSkeleton({ label, period = "all" }: Readonly<{ label: string; period?: ResearchPeriod }>) {
  return <SkeletonRegion label={label} className={styles.summary}>
    <div className={styles.performance}>
      <div className={styles.headline}><SkeletonText>000000</SkeletonText></div>
      {period !== "all" && <div className={styles.chart}><SkeletonBox className={styles.pendingChart} /></div>}
    </div>
    <div className={styles.split}>
      <SkeletonText>0000000 000000</SkeletonText>
      <SkeletonText>000000000 000000</SkeletonText>
    </div>
  </SkeletonRegion>;
}

function WalletFigures({ period, pnl, start, daily, failed }: RecordProps) {
  if (!pnl) return failed ? <span role="status">History unavailable</span> : <WalletFiguresSkeleton period={period} label="Loading wallet PnL" />;
  const estimate = period === "all" && !failed ? pricedTotals(pnl) : null;
  const totals = estimate?.totals ?? readyTotals(pnl);
  if (!totals) return <EmptyState className={styles.figureStatus} compact role="status" title={failed ? "History unavailable" : coverage(pnl)} />;
  return <>
    <div className={styles.performance}>
      <div className={styles.headline}>
        {estimate && <span role="img" aria-label="Estimated">≈ </span>}<Figure value={totals.total_usd} />
      </div>
      {period !== "all" && start != null && !!daily?.length && <WalletChart daily={daily} start={start} />}
    </div>
    <div className={styles.split}>
      <span>Realized <Figure value={totals.realized_usd} /></span>
      <span>{period === "all" ? "Unrealized" : "Unrealized Δ"} <Figure value={totals.unrealized_usd} /></span>
    </div>
    {estimate && <span className={styles.exclusions}>{skipNote(estimate.excluded)}</span>}
    {totals.total_usd === null && <span role="status">{coverage(pnl)}</span>}
  </>;
}

function RecordDetails({ address, period, pnl, retry, daily, start, hidden }: RecordProps) {
  if (!pnl && !hidden) return <div className={styles.pendingCutoff}><SkeletonText>Cutoff time · Fees &amp; details</SkeletonText></div>;
  const time = pnl?.wallet_sync.as_of_ms;
  return <details className={styles.facts}>
    <summary>{time ? receiptDay(time) + " " + utc(time).slice(11, 16) + " UTC" : "Cutoff unavailable"} · Fees &amp; details</summary>
    <div className={styles.line}>
      <span>{time ? utc(time) : "Cutoff unavailable"}</span>
      <KitButton size="sm" variant="text" onClick={retry}>Refresh</KitButton>
    </div>
    {address && <CopyAddress inline value={address} name="Copy wallet address" copyLabel="Copy wallet address" />}
    {!hidden && pnl && !pnl.history_complete && <div>Some trades or costs are missing.</div>}
    <div>{period === "all" ? "Since launch." : "Δ is the change in unrealized PnL."} Indexed Blast coins only.</div>
    <div>Gas and routed swaps excluded. Settlements include recorded fees. Fee total unavailable.</div>
    {!hidden && readyTotals(pnl) && start != null && daily?.length ? <div>
      <strong>Daily PnL</strong>
      {daily.map((value, i) => <div className={styles.line} key={start + i * 86_400_000}>
        {utc(start + i * 86_400_000)} <Figure value={value} />
      </div>)}
    </div> : null}
  </details>;
}

export function WalletSummary(props: RecordProps) {
  const { period, change, hidden, failed, retry } = props;
  return <section className={styles.summary} aria-label="Trading record">
    <div className={props.address ? styles.period : styles.line}>
      {!props.address && <strong>Blast PnL · USD</strong>}
      <Seg className={toolbar.control} aria-label="PnL period" items={periods} value={period} onValueChange={change} fit />
    </div>
    {props.address && <strong>Blast PnL · USD</strong>}
    <div className={styles.figures} data-period={period}>
      {hidden ? <ProfileListNote>Amounts hidden</ProfileListNote> : <WalletFigures {...props} />}
    </div>
    {failed ? <KitButton size="sm" onClick={retry}>Try again</KitButton> : <RecordDetails {...props} />}
  </section>;
}

type Results = Readonly<{
  pnl: Omit<SocialPnl, "period">; cards: boolean; period: ResearchPeriod; address?: string; callsign?: string;
}>;

function AssetName({ asset }: Readonly<{ asset: Results["pnl"]["assets"][number] }>) {
  return <strong className={styles.asset}>
    <CoinMark size={28} showInitial coin={{ key: asset.coin_type, symbol: asset.symbol, iconUrl: asset.icon_url }} />
    <span>{asset.symbol}</span>
  </strong>;
}

function ResultCards({ pnl, period, address, callsign }: Results) {
  const dialog = use(PnlCardDialog);
  const [card, setCard] = useState<PnlCard | null>(null);
  const [, start] = useTransition();
  const wallet = address && shortAddress(address);
  const name = wallet || callsign;
  const days = period === "all" ? undefined : period === "1w" ? 7 : 30;
  const rows = pnl.assets.filter(asset => asset.basis_usd !== null && canCreatePnlCard(asset));
  if (pnl.wallet_sync.status !== "ready") return <EmptyState role="status" title="Cards unavailable" />;
  if (!rows.length) return <EmptyActivity title="No PnL cards yet" />;
  return <>
    <PresaleHeader detail="PnL · USD" />
    {rows.map(asset => <BoardAction surface="plain" key={asset.launch_id ?? asset.presale_id} type="button" className={list.row}
      aria-haspopup="dialog" disabled={!dialog || !name}
      onClick={() => name && start(() => setCard({ callsign: name, address: wallet, wallet: !!wallet,
        asset, figures: asset, days, period: "Since launch" }))}>
      <CoinMark size={32} showInitial coin={{ key: asset.coin_type, symbol: asset.symbol, iconUrl: asset.icon_url }} />
      <span className={list.name}><b>{asset.symbol}</b><span>{days ? days + " days" : "Since launch"}</span></span>
      <span className={styles.result}><Figure value={asset.total_usd} /></span>
    </BoardAction>)}
    <Suspense fallback={null}>
      {card && dialog ? dialog({ card, onClose: () => setCard(null) }) : null}
    </Suspense>
  </>;
}

export function WalletResults(props: Results) {
  const { pnl, cards, period } = props;
  if (cards) return <ResultCards {...props} />;
  if (!pnl.assets.length) return <EmptyActivity title="No tracked Blast positions" />;
  return <div className={styles.positions}>
    <div className={styles.columns}><span>Coin</span><span>Realized</span><span>{period === "all" ? "Open" : "Open Δ"}</span><span>PnL</span></div>
    {pnl.assets.map(asset => <IntentLink key={asset.launch_id ?? asset.presale_id} href={coinPagePath(asset.coin_type)} className={styles.columns}>
      <AssetName asset={asset} />
      <Figure value={asset.realized_usd} /><Figure value={asset.unrealized_usd} />
      <Figure value={asset.total_usd} />
    </IntentLink>)}
  </div>;
}
