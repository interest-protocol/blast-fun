"use client";

import { lazy, Suspense, useState } from "react";

import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { openProfileTool } from "./profile-tool";
import { ProfileClaimRow, ProfileRecord } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";

import { PnlCardLoading } from "./PnlCardLoading";
import type { PnlCard } from "./pnl-card";
import { portfolioReturn } from "./trade-result";
import { canCreatePnlCard, pnlFigure } from "./pnl-model";
import type { Loadable } from "./use-profile-data";

const PnlCardSheet = lazy(() => import("./PnlCardSheet"));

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
  failed: boolean;
  syncing: boolean;
  partial: boolean;
  retry?: () => void;
}>) {
  if (failed) return <>Trading record unavailable. {retry ? <KitButton onClick={retry} size="xs" variant="text">Try again</KitButton> : null}</>;
  if (syncing) return <>Syncing wallet history…</>;
  return partial ? <>Waiting for complete wallet history.</> : null;
}

function canShare(value: SocialPnl | null): value is SocialPnl {
  return value !== null && value.history_complete && value.wallet_sync.status === "ready" && canCreatePnlCard(value.totals);
}

function recordState(pnl: Loadable<SocialPnl>, hidden: boolean) {
  const value = pnl.status === "ready" ? pnl.value : null;
  const total = pnlFigure(value?.totals.total_usd ?? null, hidden);
  const realized = pnlFigure(value?.totals.realized_usd ?? null, hidden);
  const unrealized = pnlFigure(value?.totals.unrealized_usd ?? null, hidden);
  const syncing = value?.wallet_sync.status === "syncing";
  const waiting = pnl.status === "loading" || pnl.status === "none" || (syncing && value?.totals.total_usd === null);
  const failed = pnl.status === "error";
  return { value, total, realized, unrealized, syncing, waiting, failed };
}

export function ProfileRecordCard({ pnl, valueTrend, hidden, own, ownerCallsign, claimable, subcent, retry }: Readonly<{
  pnl: Loadable<SocialPnl>;
  valueTrend?: readonly number[];
  hidden: boolean;
  own: boolean;
  /** Whose record this is: the callsign the shareable card carries. */
  ownerCallsign: string;
  /** What is owed and unclaimed, in dollars; null when nothing is owed. */
  claimable: string | null;
  subcent?: number;
  retry?: () => void;
}>) {
  const [card, setCard] = useState<PnlCard | null>(null);
  const { value, total, realized, unrealized, syncing, waiting, failed } = recordState(pnl, hidden);
  const shareable = own && !hidden && canShare(value);
  // The claim row is yours alone, and only while something is owed.
  const claim = own && !hidden ? claimText(claimable, subcent) : null;
  return (
    <ProfileRecord
      action={shareable ? (
        <KitButton aria-haspopup="dialog" onClick={() => setCard({ callsign: ownerCallsign, figures: value.totals, values: valueTrend, returnText: portfolioReturn(value) })} size="sm" variant="line">PnL card</KitButton>
      ) : null}
      amount={waiting ? <SkeletonText>••••••</SkeletonText> : total.text}
      claim={claim ? (
        <ProfileClaimRow
          action={<KitButtonLink href="#claims" onClick={openProfileTool} size="sm" variant="primary">Claim</KitButtonLink>}
          total={claim}
        />
      ) : null}
      label={own ? LABEL + " · All wallets" : LABEL}
      note={<RecordNote failed={failed} partial={value !== null && !value.history_complete} retry={retry} syncing={syncing} />}
      second={waiting ? <SkeletonText>Realized · Unrealized</SkeletonText> : <><b>Realized {realized.text}</b> · <b>Unrealized {unrealized.text}</b></>}
      sheet={shareable && card ? (
        <Suspense fallback={<PnlCardLoading onClose={() => setCard(null)} />}>
          <PnlCardSheet card={card} onClose={() => setCard(null)} />
        </Suspense>
      ) : null}
      tone={waiting ? null : total.tone}
    />
  );
}
