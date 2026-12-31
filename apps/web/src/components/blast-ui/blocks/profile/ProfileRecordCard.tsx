"use client";

import type { MouseEventHandler, ReactNode } from "react";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import type { PeriodPnl, PeriodPnlEstimate, PnlFigures, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import type { Loadable } from "#web/lib/query/seed.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { DiagnosticText } from "../../DiagnosticText.tsx";
import { KitButton, KitButtonLink } from "../../kit/KitButton.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { TagButton } from "../../kit/Tag.tsx";
import toolbar from "../../kit/Toolbar.module.css";
import { SkeletonText } from "../../Skeleton.tsx";
import { PnlCardButton } from "./PnlCardButton.tsx";
import { ProfileClaimRow, ProfileRecord, RecordBest } from "./ProfileBoard.tsx";
import { RecordChart } from "./RecordChart.tsx";
import { byResult, portfolioReturn, tradeReturn } from "./trade-result.ts";
import styles from "./ProfileBoard.module.css";
import { canCreatePnlCard, cardSkipNote, coinNames, PNL_PERIODS, pnlFigure, pricedTotals, rowFigure, skipCount, skipNote, type PnlPeriod } from "./pnl-model.ts";
import type { PnlCard } from "./pnl-card.ts";

/**
 * Money waiting to be taken keeps its cents, so this is not `bxUsdExact`, which drops `.00` from a
 * round amount: "$32" reads like a rounded estimate, and this is the exact figure the claim pays.
 */
function claimText(total: string | null, subcent?: number): string | null {
  if (total !== null && subcent && subcent > 0) return "<$0.01";
  const amount = total ? exactDecimal(total) : null;
  return amount && amount.n > 0n ? `$${groupDigits(fixedExact(amount, 2))}` : null;
}

/** The range switch and its read. All time comes from the record itself. */
export type RecordPeriod = Readonly<{
  range: PnlPeriod;
  setRange: (value: PnlPeriod) => void;
  result: Loadable<PeriodPnl & { estimate?: PeriodPnlEstimate }>;
  retry: () => void;
}>;

function readFailure(read: Loadable<unknown>) {
  return read.status === "error" ? read.message ?? diagnosticMessage("Trading record unavailable.") : null;
}

/** A period's figures in a card's shape: its unrealized part is the change over the period. */
function periodFigures(figures: PeriodPnl | NonNullable<PeriodPnlEstimate> | null): PnlFigures | null {
  return figures && { total_usd: figures.total_usd, realized_usd: figures.realized_usd, unrealized_usd: figures.unrealized_change_usd };
}

function recordState(pnl: Loadable<SocialPnl>, hidden: boolean, period?: RecordPeriod) {
  const lifetime = pnl.status === "ready" ? pnl.value : null;
  if (period && period.range !== "all") {
    const { result } = period;
    const slice = result.status === "ready" ? result.value : null;
    // Owner rule: never blank. Without an exact total, show the total of the coins Blast can value.
    const estimate = slice && slice.total_usd === null ? slice.estimate ?? null : null;
    const figures = estimate ?? slice;
    const total = pnlFigure(figures?.total_usd ?? null, hidden);
    const realized = rowFigure(figures?.realized_usd ?? null, hidden);
    const unrealized = rowFigure(figures?.unrealized_change_usd ?? null, hidden);
    return { slice, coins: lifetime?.assets, figures: periodFigures(figures), total, realized, unrealized, syncing: false, waiting: !hidden && result.status === "loading",
      failed: readFailure(result), value: null, excluded: estimate?.excluded ?? [], approximate: estimate !== null,
      untotaled: slice !== null && slice.total_usd === null && estimate === null };
  }
  const value = lifetime;
  const priced = value ? pricedTotals(value) : null;
  const totals = priced?.totals ?? value?.totals;
  const total = pnlFigure(totals?.total_usd ?? null, hidden);
  const realized = rowFigure(totals?.realized_usd ?? null, hidden);
  const unrealized = rowFigure(totals?.unrealized_usd ?? null, hidden);
  const syncing = value?.wallet_sync.status === "syncing";
  const waiting = !hidden && (pnl.status === "loading" || (syncing && value?.totals.total_usd === null));
  const failed = readFailure(pnl);
  const untotaled = value !== null && !syncing && totals?.total_usd === null;
  return { value, coins: value?.assets, figures: totals ?? null, total, realized, unrealized, syncing, waiting, failed, slice: null, excluded: priced?.excluded ?? [], approximate: Boolean(priced), untotaled };
}

/** The share button's own shape, filled as a skeleton, so the range switch never slides while a range loads. */
function cardActionPlaceholder() {
  return <KitButton aria-hidden="true" aria-haspopup="dialog" className={toolbar.action} disabled size="sm" tabIndex={-1} variant="line">
    <SkeletonText>PnL card</SkeletonText>
  </KitButton>;
}

/** A period's return on what it put in; null without capital. */
function sliceReturn(slice: PeriodPnl | null) {
  return slice && slice.total_usd !== null && slice.capital_usd !== null && slice.capital_usd !== "0.00"
    ? tradeReturn(BigInt(slice.total_usd.replace(".", "")), BigInt(slice.capital_usd.replace(".", ""))) : null;
}

/** The return beside the headline: only for an exact total, never for an approximate one. */
function returnText({ value, slice, approximate, waiting }: ReturnType<typeof recordState>, hidden: boolean) {
  if (hidden || waiting || approximate) return null;
  return slice ? sliceReturn(slice) : value ? portfolioReturn(value) : null;
}

/**
 * The card for the figure the record shows, never another number (owner rule, 2026-12-18): an approximate total
 * reads "≈" on the card too, with the badge's own words ("Skips BCAT, NPCS and 4 more") on it. No total, no card.
 */
function shownCard({ value, slice, coins, figures, approximate, excluded }: ReturnType<typeof recordState>, callsign: string, wallet?: string): PnlCard | null {
  if (!figures || !canCreatePnlCard(figures)) return null;
  const note = approximate ? cardSkipNote(excluded) : undefined;
  if (slice) return {
    callsign, figures, note, wallet, coins,
    days: slice.period === "1w" ? 7 : 30,
    // The daily marks add up to the exact total, so they draw only that one.
    values: !approximate && slice.daily_usd.every(v => v !== null) ? slice.daily_usd.map(Number) : undefined,
    returnText: approximate ? null : sliceReturn(slice),
  };
  // Whenever the headline shows the figure, syncing or not: the button never comes and goes beside the range switch.
  if (!value?.assets.length) return null;
  return { callsign, figures, note, wallet, coins, returnText: approximate ? null : portfolioReturn(value) };
}

function cardAction(record: ReturnType<typeof recordState>, callsign: string, wallet?: string) {
  if (record.waiting) return cardActionPlaceholder();
  const snapshot = shownCard(record, callsign, wallet);
  return snapshot ? <PnlCardButton snapshot={() => snapshot} /> : null;
}

/** The coins an approximate total skips, named on a badge; the reason is one tap away. */
function excludedFlag({ excluded, approximate }: ReturnType<typeof recordState>) {
  if (!approximate) return null;
  const names = coinNames(excluded);
  const shown = names.length > 3 ? [...names.slice(0, 3), (names.length - 3) + " more"] : names;
  const all = shown.length === 1 ? shown[0]! : shown.slice(0, -1).join(", ") + " and " + shown.at(-1);
  const note = excluded.length === 0 ? "Blast can’t price every trade here yet, so this is close but not exact."
    : "Blast can’t price " + all + " yet, so " + (excluded.length === 1 ? "it’s" : "they’re") + " skipped. The real total may be a little different.";
  return <KitPopover key="skips">
    <KitPopoverTrigger render={<TagButton />}>{excluded.length > 1 ? <span className={styles.counted}>{skipCount(excluded)}</span> : null}<span>{skipNote(excluded)}</span></KitPopoverTrigger>
    <KitPopoverNote side="bottom" align="start">{note}</KitPopoverNote>
  </KitPopover>;
}

/** Why a range has no figure, in the headline's place, instead of an empty card. */
function unavailableStatus({ untotaled, total, value, slice, failed }: ReturnType<typeof recordState>, withheld: boolean, period?: RecordPeriod) {
  if (withheld) return "This trader keeps their PnL private.";
  if (!value && !slice && !failed) return "No trading record yet.";
  if (!untotaled || total.text !== NO_VALUE) return null;
  const range = !period || period.range === "all" ? "all-time" : period.range === "1w" ? "7-day" : "30-day";
  return "No " + range + " total: Blast can’t add up every trade.";
}

function recordNote({ syncing, failed }: ReturnType<typeof recordState>, retry?: () => void, onLink?: MouseEventHandler<HTMLAnchorElement>) {
  if (failed) return <><DiagnosticText message={failed} /> {retry ? <KitButton onClick={retry} size="xs" variant="text">Try again</KitButton> : "Refresh the page to try again."}</>;
  if (syncing) return "Syncing wallet history…";
  return onLink ? <>Not linked to your account, so your total leaves it out. <KitButtonLink id="profile-record-link" href="#settings" onClick={onLink} size="xs" variant="text">Link it in Settings</KitButtonLink></> : null;
}

/** An approximate total reads "≈ +$1.20": the sign says it skips a coin, the tag says which. */
function headline({ waiting, total, approximate, untotaled, value, slice }: ReturnType<typeof recordState>, hidden: boolean) {
  if (waiting) return <SkeletonText>+$0,000.00</SkeletonText>;
  // Nothing traded is a result: zero, in the place every other result stands. No record is not.
  if (total.text === NO_VALUE) return untotaled || !(value ?? slice) ? null : "$0.00";
  return approximate && !hidden ? "≈\u00a0" + total.text : total.text;
}

/**
 * What they hold now, then what was booked and what is still open. While loading, each part is a
 * skeleton of its own shape, so the line wraps where the figures will and nothing below moves.
 */
function breakdown(record: ReturnType<typeof recordState>, ranged: boolean, worth: string | null) {
  const { realized, unrealized, waiting } = record;
  const open = ranged ? "Unrealized change" : "Unrealized";
  if (waiting) return ["Portfolio $0,000.00", "Realized +$000.00", open + " +$000.00"].map(part => <span key={part}><SkeletonText>{part}</SkeletonText></span>);
  const parts = [
    worth ? <span key="worth">Portfolio <b>{worth}</b></span> : null,
    realized.text !== NO_VALUE ? <span key="realized">Realized <b>{realized.text}</b></span> : null,
    unrealized.text !== NO_VALUE ? <span key="unrealized">{open} <b>{unrealized.text}</b></span> : null,
    excludedFlag(record),
  ].filter(part => part !== null);
  return parts.length ? parts : null;
}

/** What made the figure: the days of a range, or the best coins since launch, with what is owed last. */
function recordAside({ waiting, value, slice, failed }: ReturnType<typeof recordState>, claim: ReactNode) {
  if (waiting) return <RecordBest trades={[1, 2, 3].map(key => ({ key: String(key), symbol: <SkeletonText>TICKER</SkeletonText>, mark: null, text: <SkeletonText>+$000</SkeletonText>, tone: null }))} />;
  if (failed) return null;
  if (slice) return <RecordChart daily={slice.daily_usd} start={slice.start_ms} />;
  const best = byResult(value?.assets ?? []).filter(asset => pnlFigure(asset.total_usd).tone === "up").slice(0, claim ? 2 : 3);
  // "No trades yet" needs a record read to its end. A missing total proves nothing.
  // A result above or below zero came from trades, whatever the coins say.
  const none = value?.wallet_sync.status === "ready" && value.totals.total_usd !== null && Number(value.totals.total_usd) === 0 && !value.assets.length;
  if (!best.length && !claim && !none) return null;
  return <RecordBest claim={claim} trades={best.map(asset => ({
    key: asset.coin_type, symbol: asset.symbol, tone: "up" as const,
    mark: <CoinMark size={22} coin={{ key: asset.coin_type, coinType: asset.coin_type, symbol: asset.symbol, iconUrl: asset.icon_url }} />,
    text: pnlFigure(asset.total_usd, false, true).text,
  }))} />;
}

/** What is owed to you, one tap from claiming it. */
function claimRow(owed: string | null, onClaim?: MouseEventHandler<HTMLAnchorElement>) {
  return owed ? <ProfileClaimRow total={owed}
    action={<KitButtonLink id="profile-record-claim" href="#claims" onClick={onClaim} size="sm" variant="primary">Claim</KitButtonLink>} /> : null;
}

/** Share, then the range. The switch keeps the card's edge, so a range with nothing to share does not move it. */
function recordControls(share: ReactNode, period?: RecordPeriod) {
  if (!period) return share;
  return <>
    {share}
    <Seg aria-label="PnL range" className={toolbar.control} fit tight touch items={PNL_PERIODS} value={period.range} onValueChange={period.setRange} />
  </>;
}

const SCOPE = "Trades in Blast coins since Blast launched. Gas isn’t counted.";

/**
 * How much money this person made, first and largest, for one wallet or all of them. The card is
 * always here and always one height: no trades reads $0.00, so nothing under it moves.
 */
export function ProfileRecordCard({ onClaim, onLink, pnl, period, hidden, callsign, claimable = null, subcent, retry, worth = null, wallet, withheld = false }: Readonly<{
  onClaim?: MouseEventHandler<HTMLAnchorElement>;
  /** Set when these are the figures of a wallet your account has not linked: opens Settings, where it can be. */
  onLink?: MouseEventHandler<HTMLAnchorElement>;
  pnl: Loadable<SocialPnl>;
  period?: RecordPeriod;
  hidden: boolean;
  /** Whose record this is, on the shareable card. A wallet with no account has none to share. */
  callsign?: string;
  /** What is owed to you and unclaimed, in dollars; null when nothing is owed or it is not yours. */
  claimable?: string | null;
  subcent?: number;
  retry?: () => void;
  /** What the same wallets hold now ("$3.75"); null while unknown. */
  worth?: string | null;
  /** One wallet's record, by its address, rather than an account's across its linked wallets. */
  wallet?: string;
  /** This account does not share its results. */
  withheld?: boolean;
}>) {
  const selected = period && period.range !== "all" ? period : undefined;
  const record = recordState(pnl, hidden, period);
  const share = !hidden && callsign ? cardAction(record, callsign, wallet) : null;
  const quiet = hidden || record.waiting;
  return <ProfileRecord
    label={period ? "PnL" : "PnL · All time"}
    title={SCOPE}
    amount={headline(record, hidden)}
    change={returnText(record, hidden)}
    tone={record.waiting ? null : record.total.tone}
    second={hidden ? null : breakdown(record, Boolean(selected), worth)}
    status={quiet ? null : unavailableStatus(record, withheld, selected)}
    note={hidden ? null : recordNote(record, selected?.retry ?? retry, onLink)}
    controls={recordControls(share, period)}
    aside={hidden ? null : recordAside(record, claimRow(claimText(claimable, subcent), onClaim))}
  />;
}
