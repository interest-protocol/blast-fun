"use client";

/*
 * Your record: the headline is the PnL, not the balance -- the balance is in the header pill, two
 * inches above, and no figure appears twice on one screen.
 *
 * The label carries the scope as well as the period. Today's read is `scope: "indexed_sale_coins"`
 * and `period: "since_launch"`: coins launched on Blast, from their launch. Jose ruled on 28 Nov
 * that PnL means every Blast trade, so this is narrower than the word, and a trader who bought a
 * coin on Blast that was not launched on Blast would otherwise see a number called PnL that quietly
 * leaves it out. The qualifier comes off the label in the same change that widens the read, and the
 * range switch (1W / 1M / All) arrives with it -- there is no ranged read to drive one today, and
 * this page draws no control it cannot answer.
 *
 * The shareable PnL card stays, as the one action beside the figure. The per-coin table that used
 * to sit under it does not: its open rows are the Positions tab below, live, and its closed rows
 * are History's, which arrives with the trades read.
 */
import { lazy, Suspense, useState } from "react";

import { exactDecimal, fixedExact, groupDigits } from "@blast/core/web/exact-amount.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { CLAIMS_PATH } from "#web/components/blast-ui/nav.ts";
import { ProfileClaimRow, ProfileRecord } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";

import { PnlCardLoading } from "./PnlCardLoading";
import type { PnlCard } from "./pnl-card";
import { canCreatePnlCard, pnlFigure } from "./pnl-model";
import type { Loadable } from "./use-profile-data";

const PnlCardSheet = lazy(() => import("./PnlCardSheet"));

/** What the figure counts, said on the label rather than left for the reader to assume. */
const LABEL = "PnL · Blast launches, since launch";

/**
 * Money waiting to be taken keeps its cents, so this is not `bxUsdExact`, which drops `.00` from a
 * round amount: "$32" reads like a rounded estimate, and this is the exact figure the claim pays.
 */
function claimText(total: string): string | null {
  const amount = exactDecimal(total);
  return amount ? `$${groupDigits(fixedExact(amount, 2))}` : null;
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
  if (failed) return <>Your record could not load. {retry ? <KitButton onClick={retry} size="xs" variant="text">Try again</KitButton> : null}</>;
  if (syncing) return <>Syncing wallet history…</>;
  return partial ? <>Waiting for complete wallet history.</> : null;
}

export function ProfileRecordCard({ pnl, hidden, own, ownerCallsign, claimable, retry }: Readonly<{
  pnl: Loadable<SocialPnl>;
  hidden: boolean;
  own: boolean;
  /** Whose record this is: the callsign the shareable card carries. */
  ownerCallsign: string;
  /** What is owed and unclaimed, in dollars; null when nothing is owed. */
  claimable: string | null;
  retry?: () => void;
}>) {
  const [card, setCard] = useState<PnlCard | null>(null);
  const value = pnl.status === "ready" ? pnl.value : null;
  const total = pnlFigure(value?.totals.total_usd ?? null, hidden);
  const realized = pnlFigure(value?.totals.realized_usd ?? null, hidden);
  const unrealized = pnlFigure(value?.totals.unrealized_usd ?? null, hidden);
  const syncing = value?.wallet_sync.status === "syncing";
  const waiting = pnl.status === "loading" || pnl.status === "none" || (syncing && value?.totals.total_usd === null);
  const failed = pnl.status === "error";
  const shareable = own && value !== null && !hidden && value.history_complete && canCreatePnlCard(value.totals);
  // The claim row is yours alone, and only while something is owed.
  const claim = own && claimable !== null ? claimText(claimable) : null;
  return (
    <ProfileRecord
      action={shareable ? (
        <KitButton aria-haspopup="dialog" onClick={() => setCard({ callsign: ownerCallsign, figures: value.totals })} size="sm" variant="line">PnL card</KitButton>
      ) : null}
      amount={waiting ? <SkeletonText>+$0.00</SkeletonText> : failed ? "Unavailable" : total.text}
      claim={claim ? (
        <ProfileClaimRow
          action={<KitButtonLink href={CLAIMS_PATH} size="sm" variant="primary">Claim</KitButtonLink>}
          total={claim}
        />
      ) : null}
      label={LABEL}
      note={<RecordNote failed={failed} partial={value !== null && !value.history_complete} retry={retry} syncing={syncing} />}
      second={waiting || failed ? null : <><b>Realized {realized.text}</b> · <b>Unrealized {unrealized.text}</b></>}
      sheet={card ? (
        <Suspense fallback={<PnlCardLoading onClose={() => setCard(null)} />}>
          <PnlCardSheet card={card} onClose={() => setCard(null)} />
        </Suspense>
      ) : null}
      tone={waiting ? null : total.tone}
    />
  );
}
