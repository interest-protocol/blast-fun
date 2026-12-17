"use client";
import { shortAddress } from "@blast/core/web/format.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { KitDialog, KitDialogHeader, KitDialogPopup } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { isContinuousLinear, formatVestingAmount, type CreateVesting, type VestingAttempt } from "@blast/core/modules/vesting/model.ts";
import { linearReleaseSummary } from "#web/lib/vesting/creation-model.ts";
import { reviewVestingAmount } from "#web/lib/vesting/creation-display.ts";
import { releaseInterval, vestingDate } from "#web/lib/vesting/schedule-display.ts";
import { ReviewIdentifier } from "#web/components/blast-ui/blocks/vesting/ReviewIdentifier.tsx";
import { ReviewDisclosure } from "#web/components/blast-ui/blocks/vesting/ReviewDisclosure.tsx";
import { VestingChart } from "#web/components/blast-ui/blocks/vesting/VestingChart.tsx";
import styles from "#web/components/blast-ui/blocks/vesting/CreationReview.module.css";

export type VestingCoin = Readonly<{
  key: string;
  coinType: string;
  name: string;
  symbol: string;
  decimals: number;
  iconUrl: string | null;
  round: boolean;
  metadataAvailable?: boolean;
}>;

export type CreationReviewState = Readonly<{
  intent: CreateVesting;
  attempt: VestingAttempt;
  coin: VestingCoin;
  sender: string | null;
}>;

export function CreationReview({ review, setReview, wallet, confirm, error, cancelled = null, pending = false }: Readonly<{
  review: CreationReviewState | null;
  setReview: (value: CreationReviewState | null) => void;
  wallet: Readonly<{ busy: boolean; phase: string }>;
  confirm: () => Promise<void>;
  error: string | null;
  /** A no in the wallet: a calm status, never an alert. */
  cancelled?: string | null;
  pending?: boolean;
}>) {
  const confirming = useRef(false);
  async function create() {
    if (confirming.current || wallet.busy) return;
    confirming.current = true;
    await confirm().finally(() => { confirming.current = false; });
  }
  const phone = usePhoneLayout();
  const open = review !== null;
  const onOpenChange = (next: boolean) => { if (!next && !wallet.busy) setReview(null); };
  const finalFocus = () => document.getElementById("vesting-review");
  const title = "Review vesting";
  const sub = "Recipient and schedule cannot be changed.";
  const content = review && <ReviewContent review={review} wallet={wallet} pending={pending} error={error} cancelled={cancelled} create={create} />;
  if (phone) return <KitSheet open={open} onOpenChange={onOpenChange}>
    <KitSheetPopup className={styles.modal} finalFocus={finalFocus}>
      <KitSheetHeader title={title} />
      <p className={styles.muted}>{sub}</p>
      {content}
    </KitSheetPopup>
  </KitSheet>;
  return <KitDialog open={open} onOpenChange={onOpenChange}>
    <KitDialogPopup wide className={styles.modal} finalFocus={finalFocus}>
      <KitDialogHeader title={title} sub={sub} />
      {content}
    </KitDialogPopup>
  </KitDialog>;
}

export function ReviewContent({ review, wallet, pending, error, cancelled, create }: Readonly<{
  review: CreationReviewState; wallet: { busy: boolean; phase: string }; pending?: boolean;
  error: string | null; cancelled?: string | null; create(): Promise<void>;
}>) {
  const txUrl = useExplorerUrl("tx", review?.attempt.digest);
  return (
    <>
      {review ? <ReviewBody review={review} /> : null}
      <div className={styles.footer}>
        {review ? <div className={styles.gas}>
          <span>Maximum network gas</span>
          <span>{formatVestingAmount(review.attempt.gas_budget, 9)} SUI
            <small>{review.attempt.sponsor_reservation_id ? "Paid by Blast" : "Paid from your wallet"}</small>
          </span>
        </div> : null}
        {pending && review ? <p role="status">Submitted. Awaiting confirmation.{txUrl ? <> <a href={txUrl} target="_blank" rel="noreferrer">View original transaction</a></> : null}</p> : null}
        {error ? <p className={styles.error} key="error" role="alert">{error}</p> : cancelled ? <p className={styles.muted} key="cancelled" role="status">{cancelled}</p> : null}
        {!pending && <LockSummary review={review} />}
        <KitButton variant="primary" block size="lg" disabled={wallet.busy} onClick={() => void create()} type="button">
          <LoadingIndicator label={wallet.phase} loading={wallet.busy}>{pending ? "Check transaction status" : "Create vesting in wallet"}</LoadingIndicator>
        </KitButton>
      </div>
    </>
  );
}

function LockSummary({ review }: Readonly<{ review: CreationReviewState }>) {
  const { coin, intent } = review;
  const amount = reviewVestingAmount(intent.total, coin.metadataAvailable === false ? null : coin.decimals);
  return <p className={styles.lockSummary}>
    Lock <strong>{amount} <bdi>{coin.symbol}</bdi></strong> for <bdi>{shortAddress(intent.beneficiary)}</bdi>
    {intent.refundRecipient ? ", with unvested funds refunded if canceled." : ", with no option to cancel."}
  </p>;
}

function ReviewBody({ review }: Readonly<{ review: CreationReviewState }>) {
  const phone = usePhoneLayout();
  const { coin, intent } = review;
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  function updateScrollHint() {
    const node = scroller.current;
    if (node) setMore(node.scrollHeight - node.clientHeight - node.scrollTop > 2);
  }
  useEffect(() => {
    const observer = new ResizeObserver(updateScrollHint);
    if (scroller.current) observer.observe(scroller.current);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, []);
  const decimals = coin.metadataAvailable === false ? null : coin.decimals;
  return <div className={styles.bodyFrame}><div className={styles.body} ref={scroller} onScroll={updateScrollHint} tabIndex={0} role="region" aria-label="Vesting review details">
    <div className={styles.content} ref={content}>
    <div className={styles.asset}>
      <div className={styles.coinIdentity}>
        <CoinMark showInitial coin={coin} size={44} />
        <div><strong>{coin.symbol}</strong>{coin.name !== coin.symbol ? <span>{coin.name}</span> : null}</div>
      </div>
      <p className={styles.amount}>{reviewVestingAmount(intent.total, decimals)} <span className={styles.amountSymbol}>{coin.symbol}</span></p>
      <p className={styles.muted}>Locked in full at creation</p>
    </div>
    <div className={styles.identifiers}>
      <ReviewIdentifier label="Coin type" value={intent.coinType} coinType />
      <ReviewIdentifier label="Recipient wallet" value={intent.beneficiary} />
    </div>
    <section className={styles.section} aria-labelledby="review-schedule-title">
      <div className={styles.sectionHeading}><h3 id="review-schedule-title">Release schedule</h3><span>UTC</span></div>
      {intent.schedule.kind === "linear"
        ? <LinearSchedule schedule={intent.schedule} total={intent.total} />
        : <CustomSchedule schedule={intent.schedule} coin={coin} />}
      {phone ? <ReviewDisclosure label="Schedule preview">
        <VestingChart schedule={{ terms: intent.schedule, total: intent.total }} />
      </ReviewDisclosure> : null}
    </section>
    <section className={styles.section} aria-labelledby="review-cancellation-title">
      <div className={styles.sectionHeading}><h3 id="review-cancellation-title">Cancellation</h3>
        <span className={styles.cancellation}>{intent.refundRecipient ? "Allowed" : "Irrevocable"}</span>
      </div>
      {intent.refundRecipient ? <>
        <div className={styles.identifiers}>
          <ReviewIdentifier label="Refund wallet" value={intent.refundRecipient} />
          <ReviewIdentifier label="Who can cancel" value={intent.cancelCapRecipient!} />
        </div>
        <p className={styles.muted}>Unclaimed vested funds go to the recipient; unvested funds return to the refund wallet.</p>
        <ReviewDisclosure label="How cancellation authority works">
          <p>Cancellation authority transfers with the CancelCap. The refund wallet stays fixed; claimed funds stay with the recipient.</p>
        </ReviewDisclosure>
      </> : <p className={styles.muted}>Nobody can cancel this schedule after creation.</p>}
    </section>
    </div>
  </div><span className={styles.scrollHint}>{more ? "Scroll for more details ↓" : "All details shown"}</span></div>;
}

function ScheduleRow({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <div className={styles.scheduleRow}><dt>{label}</dt><dd>{children}</dd></div>;
}

function LinearSchedule({ schedule, total }: Readonly<{
  schedule: Extract<CreateVesting["schedule"], { kind: "linear" }>;
  total: string;
}>) {
  const summary = linearReleaseSummary(schedule, BigInt(total));
  const single = summary.first === summary.final;
  const continuous = !single && isContinuousLinear(schedule);
  const dates: (readonly [string, string | bigint])[] = [["Start", schedule.start_ms], [continuous ? "First claimable" : single ? "Release date" : "First release", summary.first]];
  if (BigInt(schedule.cliff_ms) > BigInt(0)) dates.push(["Cliff ends", summary.cliffEnd]);
  return <div className={styles.scheduleGroup}>
    <dl className={styles.schedule}>
      {dates.map(([label, value]) => <ScheduleRow key={label} label={label}>{vestingDate(value)}</ScheduleRow>)}
      <ScheduleRow label="Schedule">{continuous ? "Linear · continuous" : single ? "1 release" : `${steppedReleaseCount(schedule, BigInt(total))} releases · every ${releaseInterval(schedule.period_ms)}`}</ScheduleRow>
      {continuous || !single ? <ScheduleRow label={continuous ? "Fully vested" : "Final release"}>{vestingDate(summary.final)}</ScheduleRow> : null}
    </dl>
  </div>;
}

// Preserve historical stepped release counts, including cliff catch-up and zero-atom steps.
function steppedReleaseCount(schedule: Extract<CreateVesting["schedule"], { kind: "linear" }>, total: bigint) {
  const periods = BigInt(schedule.periods);
  const stepsAtCliff = BigInt(schedule.cliff_ms) / BigInt(schedule.period_ms);
  const nonzeroSteps = total < periods ? total : periods;
  const combinedSteps = total < periods ? (total * stepsAtCliff) / periods : stepsAtCliff;
  const cliffHasFunds = (total * stepsAtCliff) / periods > 0n;
  return nonzeroSteps - combinedSteps + (cliffHasFunds ? 1n : 0n);
}

function CustomSchedule({ schedule, coin }: Readonly<{
  schedule: Extract<CreateVesting["schedule"], { kind: "checkpoints" }>;
  coin: VestingCoin;
}>) {
  const dates = schedule.checkpoints.map((point, index) => [`Release ${index + 1}`, point.timestamp_ms] as const);
  return <div className={styles.scheduleGroup}>
    <p className={styles.customCount}>{dates.length} custom {dates.length === 1 ? "release" : "releases"}</p>
    <dl className={styles.schedule}>
      {schedule.checkpoints.map((point, index, checkpoints) => <ScheduleRow key={point.timestamp_ms} label={vestingDate(point.timestamp_ms)}>
        {reviewVestingAmount(BigInt(point.cumulative_amount) - BigInt(checkpoints[index - 1]?.cumulative_amount ?? 0), coin.metadataAvailable === false ? null : coin.decimals)} {coin.symbol}
      </ScheduleRow>)}
    </dl>

  </div>;
}
