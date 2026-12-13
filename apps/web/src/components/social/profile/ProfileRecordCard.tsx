"use client";

import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { AssetResults } from "./AssetResults";
import { openProfileTool } from "./profile-tool";
import { ProfileClaimRow, ProfileRecord } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";

import styles from "./Profile.module.css";
import { PnlCardButton } from "./PnlCardButton";
import { portfolioReturn, tradeReturn } from "./trade-result";
import { canCreatePnlCard, pnlFigure } from "./pnl-model";
import type { Loadable, usePeriodPnl } from "./use-profile-data";

/** What the figure counts, said on the label rather than left for the reader to assume. */
const LABEL = "PnL · Blast launches, since launch";

/**
 * Money waiting to be taken keeps its cents, so this is not `bxUsdExact`, which drops `.00` from a
 * round amount: "$32" reads like a rounded estimate, and this is the exact figure the claim pays.
 */
function claimText(total: string | null, subcent?: number): string | null {
  if (total !== null && subcent && subcent > 0) return "<$0.01";
  const amount = total ? exactDecimal(total) : null;
  return amount && amount.n > 0n ? `$${groupDigits(fixedExact(amount, 2))}` : null;
}

/**
 * The one line under the figure, when there is something to say: the read failed, the wallet's
 * history is still arriving, or part of it is still missing, in that order.
 */
function RecordNote({ failed, syncing, partial, retry }: Readonly<{
  failed: string | null;
  syncing: boolean;
  partial: boolean;
  retry?: () => void;
}>) {
  if (failed) return <><DiagnosticText message={failed} /> {retry ? <KitButton onClick={retry} size="xs" variant="text">Try again</KitButton> : "Refresh the page to try again."}</>;
  if (syncing) return <>Syncing wallet history…</>;
  return partial ? <>Waiting for complete wallet history.</> : null;
}

function canShare(value: SocialPnl | null): value is SocialPnl {
  return value !== null && value.assets.length > 0 && value.history_complete && value.wallet_sync.status === "ready" && canCreatePnlCard(value.totals);
}

type Period = ReturnType<typeof usePeriodPnl>;
const ranges = [["1w", "1W"], ["1m", "1M"], ["all", "All"]] as const;

function readFailure(read: Loadable<unknown>) {
  return read.status === "error" ? read.message ?? diagnosticMessage("Trading record unavailable.") : null;
}

function recordState(pnl: Loadable<SocialPnl>, hidden: boolean, period?: Period) {
  if (period && period.range !== "all") {
    const { result } = period;
    const slice = result.status === "ready" ? result.value : null;
    const total = pnlFigure(slice?.total_usd ?? null, hidden);
    const realized = pnlFigure(slice?.realized_usd ?? null, hidden);
    const unrealized = pnlFigure(slice?.unrealized_change_usd ?? null, hidden);
    return { slice, total, realized, unrealized, syncing: false, waiting: !hidden && result.status === "loading",
      failed: readFailure(result), value: null };
  }
  const value = pnl.status === "ready" ? pnl.value : null;
  const total = pnlFigure(value?.totals.total_usd ?? null, hidden);
  const realized = pnlFigure(value?.totals.realized_usd ?? null, hidden);
  const unrealized = pnlFigure(value?.totals.unrealized_usd ?? null, hidden);
  const syncing = value?.wallet_sync.status === "syncing";
  const waiting = !hidden && (pnl.status === "loading" || (syncing && value?.totals.total_usd === null));
  const failed = readFailure(pnl);
  return { value, total, realized, unrealized, syncing, waiting, failed, slice: null };
}

function cardAction({ value, slice }: ReturnType<typeof recordState>, ownerCallsign: string) {
  const snapshot = value && canShare(value) ? { callsign: ownerCallsign, figures: value.totals, returnText: portfolioReturn(value) }
    : slice && slice.total_usd !== null && slice.capital_usd !== null && slice.capital_usd !== "0.00" ? {
      callsign: ownerCallsign,
      days: slice.period === "1w" ? 7 as const : 30 as const,
      figures: { total_usd: slice.total_usd, realized_usd: slice.realized_usd, unrealized_usd: slice.unrealized_change_usd },
      values: slice.daily_usd.every(v => v !== null) ? slice.daily_usd.map(Number) : undefined,
      returnText: tradeReturn(BigInt(slice.total_usd.replace(".", "")), BigInt(slice.capital_usd.replace(".", ""))),
    } : null;
  return snapshot ? <PnlCardButton snapshot={() => snapshot} /> : null;
}

function recordLabel(own: boolean, period?: Period) {
  if (!own) return LABEL;
  if (!period || period.range === "all") return LABEL + " · All wallets";
  return "PnL · Blast launches · " + (period.range === "1w" ? "7 days" : "30 days") + " · All wallets";
}

function recordNote({ slice, value, syncing, failed }: ReturnType<typeof recordState>, retry?: () => void, period?: Period) {
  if (period && period.range !== "all" && period.result.status === "none") return "Select All or connect a wallet to see period results.";
  if (slice && slice.total_usd === null) return "Missing price, cost or transfer history.";
  return <RecordNote failed={failed} partial={value !== null && !value.history_complete} retry={retry} syncing={syncing} />;
}

function periodControls(period: Period | undefined, share: ReturnType<typeof cardAction>) {
  if (!period) return null;
  return <div className={styles.range}>
    <Segmented label="Trading PnL period" options={ranges} size="touch" value={period.range} onChange={period.setRange} />
    {share}
  </div>;
}

function breakdown({ realized, unrealized, waiting }: ReturnType<typeof recordState>, ranged: boolean) {
  if (waiting) return <SkeletonText>Realized · Unrealized</SkeletonText>;
  const booked = realized.text !== NO_VALUE;
  const open = unrealized.text !== NO_VALUE;
  if (!booked && !open) return null;
  return <>
    {booked ? <b>Realized {realized.text}</b> : null}
    {booked && open ? " · " : null}
    {open ? <b>{ranged ? "Change in unrealized" : "Unrealized"} {unrealized.text}</b> : null}
  </>;
}

function results(value: SocialPnl | null, owner?: string) {
  return value?.wallet_sync.status === "ready" && value.assets.length ?
    <AssetResults owner={owner} assets={value.assets} complete={value.history_complete} /> : null;
}

export function ProfileRecordCard({ pnl, period, hidden, own, ownerCallsign, claimable, subcent, retry }: Readonly<{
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
}>) {
  const record = recordState(pnl, hidden, period);
  const { total, waiting } = record;
  const ranged = period && period.range !== "all";
  const share = own && !hidden ? cardAction(record, ownerCallsign) : null;
  // The claim row is yours alone, and only while something is owed.
  const claim = claimText(own && !hidden ? claimable : null, subcent);
  return (
    <ProfileRecord
      action={share}
      range={periodControls(own ? period : undefined, share)}
      amount={waiting ? <SkeletonText>••••••</SkeletonText> : total.text}
      claim={claim ? (
        <ProfileClaimRow
          action={<KitButtonLink id="profile-record-claim" href="#claims" onClick={openProfileTool} size="sm" variant="primary">Claim</KitButtonLink>}
          total={claim}
        />
      ) : null}
      label={recordLabel(own, period)}
      note={hidden ? null : recordNote(record, ranged ? period.retry : retry, period)}
      second={breakdown(record, Boolean(ranged))}
      tone={waiting ? null : total.tone}
      details={hidden ? null : results(record.value, own ? ownerCallsign : undefined)}
    />
  );
}
