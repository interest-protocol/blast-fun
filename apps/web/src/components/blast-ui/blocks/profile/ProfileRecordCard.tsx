"use client";

import clsx from "clsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { TagButton } from "#web/components/blast-ui/kit/Tag.tsx";
import { InfoIcon } from "#web/components/blast-ui/Icons.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { AssetResults } from "./AssetResults.tsx";
import type { MouseEventHandler } from "react";
import { ProfileClaimRow, ProfileRecord } from "./ProfileBoard.tsx";
import type { PeriodPnl, PeriodPnlEstimate, PnlFigures, SocialPnl } from "@blast/core/web/contracts/pnl.ts";

import styles from "./Profile.module.css";
import { PnlCardButton } from "./PnlCardButton.tsx";
import { portfolioReturn, tradeReturn } from "./trade-result.ts";
import { canCreatePnlCard, cardSkipNote, pnlFigure, pricedTotals, skipNote } from "./pnl-model.ts";
import type { PnlCard } from "./pnl-card.ts";
import type { Loadable } from "#web/lib/query/seed.ts";

/** The range, first and plain; what the figure counts sits behind the info tap. */
const LABEL = "PnL · All time";

/**
 * Money waiting to be taken keeps its cents, so this is not `bxUsdExact`, which drops `.00` from a
 * round amount: "$32" reads like a rounded estimate, and this is the exact figure the claim pays.
 */
function claimText(total: string | null, subcent?: number): string | null {
  if (total !== null && subcent && subcent > 0) return "<$0.01";
  const amount = total ? exactDecimal(total) : null;
  return amount && amount.n > 0n ? `$${groupDigits(fixedExact(amount, 2))}` : null;
}

type Range = "1w" | "1m" | "all";
type Period = Readonly<{
  range: Range;
  setRange: (value: Range) => void;
  result: Loadable<PeriodPnl & { estimate?: PeriodPnlEstimate }>;
  retry: () => void;
}>;
const ranges = [{ value: "1w", label: "1W" }, { value: "1m", label: "1M" }, { value: "all", label: "All" }] as const;

function readFailure(read: Loadable<unknown>) {
  return read.status === "error" ? read.message ?? diagnosticMessage("Trading record unavailable.") : null;
}

/** A period's figures in a card's shape: its unrealized part is the change over the period. */
function periodFigures(figures: PeriodPnl | NonNullable<PeriodPnlEstimate> | null): PnlFigures | null {
  return figures && { total_usd: figures.total_usd, realized_usd: figures.realized_usd, unrealized_usd: figures.unrealized_change_usd };
}

function recordState(pnl: Loadable<SocialPnl>, hidden: boolean, period?: Period) {
  const lifetime = pnl.status === "ready" ? pnl.value : null;
  if (period && period.range !== "all") {
    const { result } = period;
    const slice = result.status === "ready" ? result.value : null;
    // Owner rule: never blank. Without an exact total, show the total of the coins Blast can value.
    const estimate = slice && slice.total_usd === null ? slice.estimate ?? null : null;
    const figures = estimate ?? slice;
    const total = pnlFigure(figures?.total_usd ?? null, hidden);
    const realized = pnlFigure(figures?.realized_usd ?? null, hidden);
    const unrealized = pnlFigure(figures?.unrealized_change_usd ?? null, hidden);
    return { slice, figures: periodFigures(figures), total, realized, unrealized, syncing: false, waiting: !hidden && result.status === "loading",
      failed: readFailure(result), value: null, excluded: estimate?.excluded ?? [], approximate: estimate !== null,
      untotaled: slice !== null && slice.total_usd === null && estimate === null };
  }
  const value = lifetime;
  const priced = value ? pricedTotals(value) : null;
  const totals = priced?.totals ?? value?.totals;
  const total = pnlFigure(totals?.total_usd ?? null, hidden);
  const realized = pnlFigure(totals?.realized_usd ?? null, hidden);
  const unrealized = pnlFigure(totals?.unrealized_usd ?? null, hidden);
  const syncing = value?.wallet_sync.status === "syncing";
  const waiting = !hidden && (pnl.status === "loading" || (syncing && value?.totals.total_usd === null));
  const failed = readFailure(pnl);
  const untotaled = value !== null && !syncing && totals?.total_usd === null;
  return { value, figures: totals ?? null, total, realized, unrealized, syncing, waiting, failed, slice: null, excluded: priced?.excluded ?? [], approximate: Boolean(priced), untotaled };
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
function shownCard({ value, slice, figures, approximate, excluded }: ReturnType<typeof recordState>, callsign: string): PnlCard | null {
  if (!figures || !canCreatePnlCard(figures)) return null;
  const note = approximate ? cardSkipNote(excluded) : undefined;
  if (slice) return {
    callsign, figures, note,
    days: slice.period === "1w" ? 7 : 30,
    // The daily marks add up to the exact total, so they draw only that one.
    values: !approximate && slice.daily_usd.every(v => v !== null) ? slice.daily_usd.map(Number) : undefined,
    returnText: approximate ? null : sliceReturn(slice),
  };
  // Whenever the headline shows the figure, syncing or not: the button never comes and goes beside the range switch.
  if (!value?.assets.length) return null;
  return { callsign, figures, note, returnText: approximate ? null : portfolioReturn(value) };
}

function cardAction(record: ReturnType<typeof recordState>, ownerCallsign: string) {
  if (record.waiting) return cardActionPlaceholder();
  const snapshot = shownCard(record, ownerCallsign);
  return snapshot ? <PnlCardButton snapshot={() => snapshot} /> : null;
}

function rangeName(range: Range) {
  return range === "1w" ? "7 days" : range === "1m" ? "30 days" : "All time";
}

function recordLabel(own: boolean, period?: Period) {
  return own && period ? "PnL · " + rangeName(period.range) : LABEL;
}

function scopeTip(own: boolean, wallet: boolean) {
  const where = wallet ? "in this wallet" : "across " + (own ? "all your" : "their") + " linked wallets";
  const note = "Trades in Blast coins since Blast launched, " + where + ". Gas isn’t counted.";
  return <KitPopover>
    <KitPopoverTrigger className={styles.scope} render={<IconButton size="sm" hit aria-label="What this PnL counts"><InfoIcon /></IconButton>} />
    <KitPopoverNote side="bottom" align="start">{note}</KitPopoverNote>
  </KitPopover>;
}

/** The coins an approximate total skips, named on a badge; the reason is one tap away. */
function excludedFlag({ excluded, approximate }: ReturnType<typeof recordState>) {
  if (!approximate) return null;
  const shown = excluded.length > 3 ? [...excluded.slice(0, 3), (excluded.length - 3) + " more"] : excluded;
  const all = shown.length === 1 ? shown[0]! : shown.slice(0, -1).join(", ") + " and " + shown.at(-1);
  const note = excluded.length === 0 ? "Blast can’t price every trade here yet, so this is close but not exact."
    : "Blast can’t price " + all + " yet, so " + (excluded.length === 1 ? "it’s" : "they’re") + " skipped. The real total may be a little different.";
  return <KitPopover>
    <KitPopoverTrigger render={<TagButton />}>{skipNote(excluded)}</KitPopoverTrigger>
    <KitPopoverNote side="bottom" align="start">{note}</KitPopoverNote>
  </KitPopover>;
}

/** Why a range has no figure, in the headline's place, instead of an empty card. */
function unavailableStatus({ untotaled, total }: ReturnType<typeof recordState>, period?: Period) {
  if (!untotaled || total.text !== NO_VALUE) return null;
  const range = !period || period.range === "all" ? "all-time" : period.range === "1w" ? "7-day" : "30-day";
  return "No " + range + " total: Blast can’t value every trade in this range.";
}

function recordNote({ syncing, failed }: ReturnType<typeof recordState>, retry?: () => void) {
  if (failed) return <><DiagnosticText message={failed} /> {retry ? <KitButton onClick={retry} size="xs" variant="text">Try again</KitButton> : "Refresh the page to try again."}</>;
  return syncing ? "Syncing wallet history…" : null;
}

/** An approximate total reads "≈ +$1.20": the sign says it skips a coin, the tag says which. */
function headline({ waiting, total, approximate }: ReturnType<typeof recordState>, hidden: boolean) {
  if (waiting) return <SkeletonText>••••••</SkeletonText>;
  if (total.text === NO_VALUE) return null;
  return approximate && !hidden ? "≈\u00a0" + total.text : total.text;
}

function periodControls(period: Period | undefined, share: ReturnType<typeof cardAction>) {
  if (!period) return null;
  return <div className={styles.range}>
    <Seg className={toolbar.control} aria-label="Trading PnL period" items={ranges} size="lg" fit value={period.range} onValueChange={period.setRange} />
    {share}
  </div>;
}

/**
 * What you hold now, then what was booked and what is still open. While loading, each part is a
 * skeleton of its own shape, so the line wraps where the figures will and nothing below moves.
 */
function breakdown({ realized, unrealized, waiting }: ReturnType<typeof recordState>, ranged: boolean, worth?: string | null) {
  const unrealizedLabel = ranged ? "Change in unrealized" : "Unrealized";
  const parts = waiting
    ? [worth !== undefined ? "Portfolio $000.00" : null, "Realized −$00.00", unrealizedLabel + " +$00.00"].filter(part => part !== null)
      .map(part => <span key={part}><SkeletonText>{part}</SkeletonText></span>)
    : [
      worth ? <span key="worth">Portfolio <b>{worth}</b></span> : null,
      realized.text !== NO_VALUE ? <span key="realized">Realized <b>{realized.text}</b></span> : null,
      unrealized.text !== NO_VALUE ? <span key="unrealized">{unrealizedLabel} <b>{unrealized.text}</b></span> : null,
    ].filter(part => part !== null);
  if (parts.length === 0) return null;
  return parts.flatMap((part, i) => i === 0 ? [part] : [" · ", part]);
}

function results(value: SocialPnl | null, owner?: string, waiting = false) {
  // While the lifetime record loads, its "PnL by coin" row holds its place.
  if (waiting) return <div aria-hidden="true" className={clsx(styles.results, styles.resultsWait)}><SkeletonText>PnL by coin</SkeletonText></div>;
  return value?.wallet_sync.status === "ready" && value.assets.length ?
    <AssetResults owner={owner} assets={value.assets} /> : null;
}

function recordAvailability(pnl: Loadable<SocialPnl>, period?: Period) {
  const selected = period && period.range !== "all" ? period : undefined;
  const missing = !selected || selected.result.status === "none";
  return {
    selected,
    empty: missing && pnl.status === "none",
    lifetimeOnly: selected && missing && pnl.status === "ready",
  };
}

export function ProfileRecordCard({ onClaim, pnl, period, hidden, own, ownerCallsign, claimable, subcent, retry, worth, wallet = false }: Readonly<{
  onClaim?: MouseEventHandler<HTMLAnchorElement>;
  pnl: Loadable<SocialPnl>;
  period?: Period;
  hidden: boolean;
  own: boolean;
  /** Whose record this is: the callsign the shareable card carries. */
  ownerCallsign: string;
  /** What is owed and unclaimed, in dollars; null when nothing is owed. */
  claimable: string | null;
  subcent?: number;
  retry?: () => void;
  /**
   * The owner's portfolio value now, as the header shows it ("$3.75"); null while unknown. Left out
   * for a visitor: what someone holds stays theirs, even when their PnL is public.
   */
  worth?: string | null;
  /** One wallet's record, on its own page, rather than an account's across its linked wallets. */
  wallet?: boolean;
}>) {
  const canAct = own && !hidden;
  const claim = claimText(canAct ? claimable : null, subcent);
  const claimRow = claim ? (
    <ProfileClaimRow
      action={<KitButtonLink id="profile-record-claim" href="#claims" onClick={onClaim} size="sm" variant="primary">Claim</KitButtonLink>}
      total={claim}
    />
  ) : null;
  const { selected, empty, lifetimeOnly } = recordAvailability(pnl, period);
  if (own && empty) return claimRow;
  const record = recordState(pnl, hidden, period);
  const note = lifetimeOnly ? "Select All to see lifetime PnL." : recordNote(record, selected?.retry ?? retry);
  const share = !hidden && !wallet && ownerCallsign ? cardAction(record, ownerCallsign) : null;
  return (
    <ProfileRecord
      action={share}
      range={periodControls(own ? period : undefined, share)}
      amount={headline(record, hidden)}
      change={returnText(record, hidden)}
      claim={claimRow}
      label={wallet ? "Blast PnL · All time" : recordLabel(own, period)}
      second={breakdown(record, Boolean(selected), own ? worth : undefined)}
      {...recordFacts(record, { hidden, note, selected, own, wallet, owner: wallet ? undefined : ownerCallsign })}
    />
  );
}

/** What surrounds the figures: its colour, the left-out coins, why a range has none, and the per-coin results. */
function recordFacts(record: ReturnType<typeof recordState>, { hidden, note, selected, own, wallet, owner }: Readonly<{
  hidden: boolean; note: ReturnType<typeof recordNote> | string; selected?: Period; own: boolean; wallet: boolean; owner?: string;
}>) {
  const quiet = hidden || record.waiting;
  return {
    // Drawn while loading too: the label row keeps its width when the figure arrives.
    scope: scopeTip(own, wallet),
    note: hidden ? null : note,
    status: quiet ? null : unavailableStatus(record, selected),
    flag: quiet ? null : excludedFlag(record),
    tone: record.waiting ? null : record.total.tone,
    // The owner opens PnL by coin from the wallet card, beside Withdraw and Deposit.
    details: hidden || own ? null : results(record.value, owner, record.waiting && !selected),
  };
}
