"use client";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { coinDisplayAlias } from "@blast/core/modules/social/coins/coin-catalog.ts";

import fade from "#web/components/blast-ui/FadeCard.module.css";
import clsx from "clsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { vestingEligibilitySchema } from "@blast/core/modules/vesting/responses.ts";

import { VestingCapabilityUnavailable, retryVestingRead } from "./read-availability";

import { VestingSubmissionPendingError, VestingReviewRequiredError } from "./vesting-errors";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { SkeletonLine, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useQuery } from "@tanstack/react-query";
import { useCommitClock } from "#web/components/social/commit/commit-clock.ts";
import { useBoundaryClock } from "#web/components/social/use-boundary-clock.ts";
import { useHasWallet } from "#web/components/social/use-has-wallet.ts";
import { useOpenSignIn } from "#web/components/social/SignInGate.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import {
  Sheet,
  SheetCta,
  SheetClose,
  SheetHeading,
} from "#web/components/blast-ui/Sheet.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { EXPLORER_NAMES, explorerObjectUrl, explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import {
  formatVestingAmount,
  vestingAmounts,
  type VestingAttempt,
  type PublicVesting,
  type VestingDetail as Detail,
  type VestingIntent,
} from "@blast/core/modules/vesting/model.ts";
import { useVestingWallet } from "./use-vesting-wallet";
import { walletBlock } from "#web/components/social/wallet-block.ts";
import { useVestingAccountState, vestingAccountKey } from "./use-account-state";
import { VestingShare } from "#web/components/blast-ui/blocks/vesting/VestingCard.tsx";
import { AllocationBar } from "#web/components/blast-ui/blocks/vesting/CoinVesting.tsx";
import { RiskBadge } from "#web/components/blast-ui/blocks/vesting/VestingList.tsx";
import { ExternalIcon, LockIcon, ScheduleIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MainAction, type ActionBlock, type MainActionProps } from "#web/components/blast-ui/kit/MainAction.tsx";
import { duration, timeline } from "#web/lib/vesting/directory.ts";
import { oneTimeRelease, scheduleBounds, scheduleCadence } from "#web/lib/vesting/schedule-display.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { OneTimeRelease } from "#web/components/blast-ui/blocks/vesting/OneTimeRelease.tsx";
import { Identifier, TokenAmount, ExactDate } from "./DetailValues";
import {
  releaseAfter,
  isContinuousSchedule,
  scheduleState,
} from "#web/lib/vesting/detail-schedule.ts";
import detailStyles from "./VestingDetail.module.css";
import { DetailChart } from "./DetailChart";
import { reportVestingAction } from "./feedback";
import styles from "#web/components/blast-ui/blocks/vesting/Vesting.module.css";

/** The chart's "now" dot moves on at least this often. */
const VIEW_STEP_MS = 60_000;

/**
 * When the page's figures next change: the schedule's next release, at most
 * a minute away; never once it has ended. A continuous schedule turns at its
 * first unlock and at its end; in between only its amounts move, and they
 * tick by themselves (`useLiveAmounts`).
 */
function nextChange(schedule: PublicVesting, nowMs: number): number | null {
  if (schedule.status !== "active") return null;
  const now = BigInt(nowMs);
  const next = releaseAfter(schedule, now);
  if (!next) return null;
  const bounds = scheduleBounds(schedule.terms);
  const vesting = isContinuousSchedule(schedule) && bounds !== null && (vestingAmounts(schedule, now)?.vested ?? BigInt(0)) > BigInt(0);
  return Math.min(Number(vesting ? bounds[1] : next.time), nowMs + VIEW_STEP_MS);
}

function useDetailView({ initial }: Readonly<{ initial: Detail }>) {
  const wallet = useVestingWallet(),
    toast = useToast(),
    { explorer } = useDevicePrefs();
  const owner = vestingAccountKey(wallet.viewer, wallet.wallet);
  const currentOwner = useRef(owner);
  useLayoutEffect(() => { currentOwner.current = owner; }, [owner]);
  const [error, setError] = useVestingAccountState<string | null>(owner, null),
    /** A no in the wallet: a calm status line beside the review, never an error. */
    [cancelled, setCancelled] = useVestingAccountState<string | null>(owner, null),
    [preparing, setPreparing] = useVestingAccountState<Exclude<
      VestingIntent["action"],
      "create"
    > | null>(owner, null),
    [attempt, setAttempt] = useVestingAccountState<VestingAttempt | null>(owner, null);
  const actionTrigger = useRef<HTMLElement | null>(null);
  const [submitted, setSubmitted] = useVestingAccountState(owner, false);
  const [reviewOpen, setReviewOpen] = useVestingAccountState(owner, false);
  const [checking, setChecking] = useVestingAccountState(owner, false);
  const read = useQuery({
    queryKey: ["vesting", initial.schedule.schedule_id],
    initialData: initial,
    queryFn: async () => {
      const response = await gatedFetch(
        `/api/vesting/${initial.schedule.schedule_id}`,
      );
      if (!response.ok) throw new Error("Unable to refresh schedule");
      return (await response.json()) as Detail;
    },
    refetchInterval: (query) => pollInterval(15_000, query),
  });
  const eligibility = useQuery({
    queryKey: [
      "blast",
      "me",
      "vesting-eligibility",
      initial.schedule.schedule_id,
      wallet.wallet,
      wallet.viewer.sessionIdentity ?? null,
    ],
    enabled: wallet.viewer.signedIn && !wallet.viewer.sessionPending && !wallet.walletLoading && !wallet.walletError && !!wallet.wallet,
    queryFn: async ({ signal }) => {
      const response = await callSocialApi(
        { getAccessToken: wallet.viewer.getAccessToken ?? (async () => null), signal },
        `/api/social/me/vesting?schedule_id=${initial.schedule.schedule_id}`,
        { method: "GET" },
        vestingEligibilitySchema,
      );
      if (response.status === "refused" && response.reasons?.includes("vesting_authority_unavailable"))
        throw new VestingCapabilityUnavailable("We can’t check who can cancel this schedule yet. Try again later.");
      if (response.status !== "ok")
        throw new Error("Unable to check cancellation capability");
      return response.body.can_cancel;
    },
    retry: retryVestingRead,
    refetchInterval: (query) => query.state.error instanceof VestingCapabilityUnavailable ? false : pollInterval(15_000, query),
    refetchOnWindowFocus: (query) => !(query.state.error instanceof VestingCapabilityUnavailable),
  });
  const raw = read.data.schedule;
  const alias = coinDisplayAlias(raw.coin_type);
  const schedule = alias ? { ...raw, coin_symbol: alias.symbol, coin_name: alias.name } : raw;
  // Never older than the latest read: its `released` may already count what vested since the page's last turn.
  const clock = useBoundaryClock((at) => nextChange(schedule, at), read.data.now_ms);
  const now = BigInt(clock),
    amounts = vestingAmounts(schedule, now),
    bounds = scheduleBounds(schedule.terms);
  const symbol =
    schedule.coin_symbol ?? schedule.coin_type.split("::").at(-1) ?? "coin";
  const next =
    schedule.status === "active" ? releaseAfter(schedule, now) : null;
  async function prepare(action: VestingIntent["action"]) {
    if (action === "create") return;
    actionTrigger.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (submitted && attempt) { setReviewOpen(true); return; }
    setError(null);
    setCancelled(null);
    setSubmitted(false);
    setPreparing(action);
    await reportVestingAction(
      async () => {
        setAttempt(
          await wallet.prepare({ action, scheduleId: schedule.schedule_id }),
        );
        setReviewOpen(true);
      },
      setError,
      () => setPreparing(null),
    );
  }
  async function confirm() {
    if (!attempt || wallet.viewer.sessionPending || !wallet.viewer.signedIn) return;
    if (!submitted && (wallet.walletLoading || wallet.walletError || !wallet.wallet)) return;
    setError(null);
    setCancelled(null);
    setChecking(true);
    await reportVestingAction(
      async () => {
        const result = submitted
          ? await wallet.refresh(attempt)
          : await wallet.execute(attempt).catch((caught: unknown) => {
              if (caught instanceof VestingSubmissionPendingError) setSubmitted(true);
              if (caught instanceof VestingReviewRequiredError) {
                setSubmitted(false);
                setAttempt(null);
              }
              throw caught;
            });
        setSubmitted(true);
        if (result.state === "submitted") return;
        if (result.state === "failed") {
          setAttempt(null);
          setSubmitted(false);
          throw new Error(
            "The transaction failed. No vesting payout was made. Network gas may still have been charged.",
          );
        }
        setAttempt(null);
        if (currentOwner.current !== owner) return;
        toast(
          attempt.action === "claim"
            ? "Vested coins claimed"
            : attempt.action === "cancel"
              ? "Vesting canceled"
              : "Schedule closed",
          { transaction: { digest: result.digest, status: "confirmed" } },
        );
        await Promise.all([read.refetch(), eligibility.refetch()]);
      },
      (caught) => setError(caught),
      () => setChecking(false),
      setCancelled,
    );
  }
  const view = {
    schedule,
    amounts,
    symbol,
    bounds,
    unlock: oneTimeRelease(schedule),
    now,
    next,
    wallet,
    preparing,
    prepare,
    eligibility,
    read,
    error,
    cancelled,
    submitted,
    reviewOpen,
    setReviewOpen,
    checking,
    attempt,
    setAttempt,
    actionTrigger,
    confirm,
    explorer,
  };
  return { ...view, initial };
}
type DetailView = ReturnType<typeof useDetailView>;

/**
 * The amounts to the second while a continuous schedule vests (money: as
 * fresh as the page-wide second clock left them), read where they show;
 * otherwise the page's, which turns at each release.
 */
function useLiveAmounts({ schedule, amounts, now }: DetailView): DetailView["amounts"] {
  const live = schedule.status === "active" && isContinuousSchedule(schedule) && amounts !== null && amounts.vested > BigInt(0) && amounts.unvested > BigInt(0);
  const tick = useCommitClock(live);
  return live && BigInt(tick) > now ? vestingAmounts(schedule, BigInt(tick)) : amounts;
}

/** One of the schedule's amounts, redrawn by itself while it vests continuously. */
function LiveAmount({ view, part, label, compact }: Readonly<{
  view: DetailView;
  part: "releasable" | "unvested";
  label: string;
  compact?: boolean;
}>) {
  const amounts = useLiveAmounts(view);
  return amounts ? <DisplayAmount view={view} value={amounts[part]} label={label} compact={compact} /> : null;
}

export function VestingDetail(props: Readonly<{ initial: Detail }>) {
  const view = useDetailView(props);
  const { schedule, symbol, wallet } = view;
  const scheduleUrl = explorerObjectUrl(view.explorer, schedule.schedule_id);
  return (
    <div className={clsx(styles.page, detailStyles.page)}>
      <header className={detailStyles.header}>
        <div className={styles.identity}>
          <CoinMark
            coin={{
              key: schedule.coin_type,
              coinType: schedule.coin_type,
              symbol,
              iconUrl: schedule.coin_icon_url,
              round: false,
            }}
            size={44}
          />
          <div>
            <h1>{schedule.coin_name ?? symbol} vesting</h1>
            <p>
              {view.unlock !== null ? symbol : scheduleCadence(schedule)}
              {schedule.terms.kind === "linear" && !isContinuousSchedule(schedule) && view.unlock === null
                ? ` · ${schedule.terms.periods} steps`
                : null}
            </p>
          </div>
        </div>
        <div className={detailStyles.headerActions}>
          {scheduleUrl ? <KitButtonLink variant="text" href={scheduleUrl} title={`Open this schedule on ${EXPLORER_NAMES[view.explorer]}`}
            target="_blank" rel="noopener noreferrer" icon={<ExternalIcon />}><span>View on explorer</span></KitButtonLink> : null}
          <VestingShare schedule={schedule} symbol={symbol} now={view.now} />
        </div>
      </header>
      <ScheduleOverview view={view} />
      <ActionReview view={view} />
      {wallet.node}
    </div>
  );
}

function DisplayAmount({
  view,
  value,
  label,
  compact = true,
}: Readonly<{
  view: DetailView;
  value: bigint | string;
  label: string;
  compact?: boolean | "gain";
}>) {
  return (
    <TokenAmount
      value={value}
      decimals={view.schedule.coin_decimals}
      symbol={view.symbol}
      label={label}
      compact={compact}
    />
  );
}

function NextUnlock({ view }: Readonly<{ view: DetailView }>) {
  const { schedule, amounts, bounds, next } = view;
  if (schedule.status !== "active") return null;
  const complete = amounts?.unvested === BigInt(0);
  const continuous = isContinuousSchedule(schedule);
  const unlockAt = continuous && bounds ? bounds[1] : next?.time;
  return (
    <div className={detailStyles.timeline}>
      {complete && bounds ? (
        <>
          <span>Completed</span>
          <ExactDate value={bounds[1]} />
        </>
      ) : next && unlockAt !== undefined ? (
        <>
          <span><ScheduleIcon name="next" />{continuous ? "Fully unlocks" : "Next unlock"}</span>
          <strong>{duration(unlockAt - view.now, false)}</strong>
          {!continuous ? (
            <span className={detailStyles.nextPayout}>
              <span className={detailStyles.nextAmount}>
                <DisplayAmount compact="gain" view={view} value={next.amount} label="next release amount" />
              </span>
              <ExactDate value={unlockAt} clock={unlockAt - view.now < BigInt(86_400_000)} />
            </span>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Breakdown({ view }: Readonly<{ view: DetailView }>) {
  const amounts = useLiveAmounts(view);
  if (!amounts || view.schedule.status === "canceled") return null;
  return <AllocationBar locked={amounts.unvested} ready={amounts.releasable} paid={BigInt(view.schedule.released)} />;
}

function ScheduleOverview({ view }: Readonly<{ view: DetailView }>) {
  const { schedule, amounts, unlock } = view;
  if (unlock !== null && schedule.status !== "canceled") {
    return (
      <section className={detailStyles.overview}>
        <div className={clsx(detailStyles.overviewTop, detailStyles.single)}>
          <OneTimeRelease schedule={schedule} now={view.now} unlock={unlock} symbol={view.symbol} />
          <div className={clsx("card", fade.surface, fade.solid, styles.panel, detailStyles.claimPane)}>
            <VestingActions view={view} />
          </div>
        </div>
        <ScheduleManagement view={view} />
      </section>
    );
  }
  return (
    <section className={detailStyles.overview}>
      <div className={detailStyles.overviewTop}>
        <div className={clsx("card", fade.surface, fade.solid, styles.panel, detailStyles.claimPane)}>
          <div className={detailStyles.currentState}>
            <RiskBadge row={schedule} />
            {schedule.status !== "canceled" && <h2>
              {scheduleState(schedule, view.now).replace(
                " · claim available",
                "",
              )}
            </h2>}
          </div>
          <VestingActions next view={view} />
          <Breakdown view={view} />
          <dl className={detailStyles.balances}>
            <div>
              <dt><ScheduleIcon name="paid" />
                {schedule.status === "canceled"
                  ? "Paid to beneficiary"
                  : "Claimed"}
              </dt>
              <dd>
                <DisplayAmount
                  view={view}
                  value={schedule.released}
                  label="claimed amount"
                />
              </dd>
            </div>
            <div>
              <dt><ScheduleIcon name="total" />Total</dt>
              <dd>
                <DisplayAmount
                  view={view}
                  value={schedule.total}
                  label="total allocation"
                />
              </dd>
            </div>
            {amounts ? (
              <div>
                <dt><LockIcon />Locked</dt>
                <dd>
                  <LiveAmount view={view} part="unvested" label="locked amount" />
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
        <div className={detailStyles.context}>
          {schedule.status === "canceled" && (
            <div className={clsx("card", fade.surface, detailStyles.settlement)}>
              <h2>Refunded</h2>
              <strong><DisplayAmount view={view} value={schedule.refunded} label="refunded amount" /></strong>
              <p>Accrued tokens went to the recipient. The rest went to the refund wallet.</p>
              {unlock !== null && <p>Planned unlock <ExactDate value={unlock} clock /></p>}
              {view.bounds && <p>{unlock === null && "The chart shows the original projection. "}No more releases are due.</p>}
            </div>
          )}
          {view.bounds && unlock === null ? (
            <div className={clsx("card", fade.surface, styles.panel, detailStyles.timing)}>
              <NextUnlock view={view} />
              <ScheduleProgress view={view} />
              <ScheduleFacts view={view} />
            </div>
          ) : null}
          <ScheduleManagement view={view} />
          </div>
      </div>
      {view.bounds && unlock === null ? (
        <div className={clsx("card", fade.surface, styles.panel, detailStyles.chartCard)}>
          <DetailChart schedule={schedule} now={view.now} />
        </div>
      ) : null}
    </section>
  );
}

function ScheduleProgress({ view }: Readonly<{ view: DetailView }>) {
  const span = timeline(view.schedule, view.now);
  if (!span?.term || view.schedule.status !== "active") return null;
  const { start, elapsed, percent } = span.term;
  return <div className={detailStyles.elapsed}>
    <span>{view.now < start ? "Starts " + duration(start - view.now, false) : duration(elapsed) + " elapsed"}</span>
    <b>{duration(span.remaining)} left</b>
    <progress aria-label="Schedule elapsed" max={100} value={percent} />
  </div>;
}

function scheduleLabels(schedule: DetailView["schedule"], upcoming: boolean) {
  if (schedule.status === "canceled") return { start: "Planned start", end: "Planned end" };
  return {
    start: upcoming ? "Starts" : "Started",
    end: isContinuousSchedule(schedule) ? "Fully vested" : "Final release",
  };
}

function ScheduleFacts({ view }: Readonly<{ view: DetailView }>) {
  const { schedule, bounds, amounts } = view;
  const completionShown =
    schedule.status === "active" && amounts?.unvested === BigInt(0);
  if (!bounds) return null;
  const labels = scheduleLabels(schedule, view.now < bounds[0]);
  return (
    <dl className={detailStyles.scheduleFacts}>
      {schedule.terms.kind === "linear" ? (
        <div>
          <dt>{labels.start}</dt>
          <dd>
            <ExactDate value={bounds[0]} />
          </dd>
        </div>
      ) : null}
      {!completionShown ? (
        <div>
          <dt>{labels.end}</dt>
          <dd>
            <ExactDate value={bounds[1]} />
          </dd>
        </div>
      ) : null}
      {schedule.terms.kind === "linear" &&
      BigInt(schedule.terms.cliff_ms) > BigInt(0) ? (
        <div>
          <dt>Cliff</dt>
          <dd>
            <ExactDate
              value={
                BigInt(schedule.terms.start_ms) +
                BigInt(schedule.terms.cliff_ms)
              }
            />
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

/** When coins come next: the button says there is nothing to claim, never the date. */
function nextRelease({ schedule, amounts, next, unlock }: DetailView): ReactNode {
  if (schedule.status !== "active" || amounts?.releasable !== BigInt(0) || !next || unlock !== null) return null;
  return <>{amounts.vested === BigInt(0) ? "First" : "Next"} release: <ExactDate value={next.time} />.</>;
}

/** Why nothing can be claimed here, whoever is looking. */
function scheduleBlock({ schedule, amounts, next, read }: DetailView): ActionBlock | null {
  if (schedule.status !== "active") return { reason: `This vesting is ${schedule.status}` };
  if (read.isError) return { reason: "The schedule didn’t load. Try again", fix: () => void read.refetch() };
  if (!amounts) return { reason: "The release data is unavailable", tone: "wrong" };
  if (amounts.releasable > BigInt(0)) return null;
  return { reason: next ? "Nothing to claim yet" : "All coins are claimed" };
}

function claimBlock(view: DetailView): ActionBlock | null {
  const { wallet, schedule } = view;
  const reason = scheduleBlock(view);
  if (schedule.status !== "active" || reason?.fix || !wallet.viewer.signedIn || wallet.viewer.sessionPending) return reason;
  // Before "Nothing to claim yet": canceling waits for the wallet too, and this is where it is read again.
  const noWallet = walletBlock(wallet);
  if (noWallet?.fix) return noWallet;
  if (reason || noWallet || wallet.walletLoading) return reason ?? noWallet;
  return wallet.wallet === schedule.beneficiary ? null : { reason: "Only the recipient can claim" };
}

function claimAction(view: DetailView, signIn: () => void): Pick<MainActionProps, "verb" | "block" | "waiting" | "working" | "onPress"> {
  const { wallet, preparing, prepare, attempt, reviewOpen } = view;
  const { viewer } = wallet;
  if (attempt && !reviewOpen) return { verb: "Check transaction status", onPress: () => void prepare(attempt.action) };
  const block = claimBlock(view);
  if (!block && !viewer.sessionPending && !viewer.signedIn) return { verb: "Sign in", onPress: signIn };
  return {
    verb: "Claim vested coins",
    block,
    working: preparing === "claim" ? "Preparing your claim…" : null,
    waiting: viewer.sessionPending || wallet.walletLoading ? "Checking your wallet" : preparing !== null || wallet.busy || attempt !== null,
    onPress: () => void prepare("claim"),
  };
}

function WalletRoute({ view }: Readonly<{ view: DetailView }>) {
  const { schedule, wallet } = view;
  if (schedule.creator === schedule.beneficiary) {
    return <div className={detailStyles.self}>
      <span>Creator &amp; recipient{wallet.wallet === schedule.beneficiary && " · You"}</span>
      <CopyAddress inline value={schedule.beneficiary} copyLabel="Copy creator and recipient address" />
    </div>;
  }
  const party = (address: string, from: boolean) => (
    <div>
      <span>{from ? "Creator" : "Recipient"}{address === wallet.wallet && <b> · You</b>}</span>
      <Identifier value={address} compact label={from ? "creator address" : "beneficiary address"} />
    </div>
  );
  return <div className={detailStyles.beneficiary}>
    {schedule.creator && <>{party(schedule.creator, true)}<ScheduleIcon name="send" /></>}
    {party(schedule.beneficiary, false)}
  </div>;
}

/** What can be claimed now, or what was paid once the vesting is over. */
function ClaimAmount({ view, over }: Readonly<{ view: DetailView; over: boolean }>) {
  if (!view.amounts) return null;
  const { releasable } = view.amounts;
  return (
    <div className={detailStyles.claimAmount} data-ready={(!over && releasable > BigInt(0)) || undefined}>
      <DisplayAmount
        view={view}
        value={over ? BigInt(view.schedule.released) : releasable}
        label={over ? "claimed amount" : "claimable amount"}
        compact
      />
    </div>
  );
}

/** The claim box: its amount, button and note follow the live amounts. */
/** `next`: a phone reads the next unlock here, a wider page beside the dates (the stylesheet shows one of them). */
function VestingActions({ next = false, view: page }: Readonly<{ next?: boolean; view: DetailView }>) {
  const view = { ...page, amounts: useLiveAmounts(page) };
  const { read, error, attempt } = view;
  const signIn = useOpenSignIn();
  const release = nextRelease(view);
  // A closed or canceled vesting has nothing left to claim: it says what was paid, and offers no button.
  const over = page.schedule.status !== "active";
  return (
    <div className={detailStyles.claim}>
      <h3>{over ? "Claimed" : <><ScheduleIcon name="ready" />Available to claim</>}</h3>
      <ClaimAmount view={view} over={over} />
      {next && view.bounds ? <NextUnlock view={view} /> : null}
      <WalletRoute view={view} />
      {over && !attempt ? null : <MainAction {...claimAction(view, signIn)} className={detailStyles.claimAction} aria-describedby={release ? "vesting-next-release" : undefined} />}
      {release ? <p id="vesting-next-release">{release}</p> : null}
      {read.isError ? <p>Displaying the last confirmed schedule.</p> : null}
      <ClaimGas view={view} />
      {error && !attempt ? (
        <p className={styles.error} role="alert">
          <DiagnosticText message={error} />
        </p>
      ) : null}
    </div>
  );
}

function ClaimGas({ view: { amounts, wallet } }: Readonly<{ view: DetailView }>) {
  const hasWallet = useHasWallet();
  if (!amounts || amounts.releasable <= BigInt(0)) return null;
  // Its line is there while the wallet is read, so what stands below stays.
  if (hasWallet && wallet.walletLoading) return <p aria-hidden="true"><SkeletonText>Gas covered by Blast</SkeletonText></p>;
  if (hasWallet && wallet.walletError) return <p>Gas can’t be checked right now</p>;
  if (wallet.fee === "sponsored") return <p>Gas covered by Blast</p>;
  if (wallet.fee === "wallet") return <p>Network gas paid in SUI</p>;
  return null;
}

function ScheduleManagement({ view }: Readonly<{ view: DetailView }>) {
  const { schedule } = view;
  if (schedule.status !== "active") return null;
  if (!schedule.refund_recipient && schedule.released !== schedule.total) return null;
  const explanation = schedule.refund_recipient ? cancellationExplanation(view) : null;
  return (
    <section className={clsx("card", fade.surface, styles.panel, detailStyles.management)}>
      <div>
        <h2>{schedule.refund_recipient ? "Cancellation" : "Fully claimed"}</h2>
        {explanation ? (
          <p id="vesting-cancel-explanation" role="status">
            {explanation}
          </p>
        ) : null}
      </div>
      <ManageVestingActions view={view} />
    </section>
  );
}

function reviewTitle(attempt: VestingAttempt | null): string {
  if (attempt?.action === "cancel") return "Cancel this vesting?";
  if (attempt?.action === "close") return "Close empty schedule";
  return "Claim vested coins";
}

/** The submitted attempt's status line, with its transaction on the viewer's explorer when the digest is known. */
function PendingConfirmation({ explorer, digest }: Readonly<{ explorer: DetailView["explorer"]; digest: string | null | undefined }>) {
  const txUrl = digest ? explorerTransactionUrl(explorer, digest) : null;
  return (
    <p role="status">
      Confirmation is pending. Check the original transaction before
      preparing another.
      {txUrl ? <>{" "}<a href={txUrl} target="_blank" rel="noreferrer">View transaction ↗</a></> : null}
    </p>
  );
}

function ActionReview({ view }: Readonly<{ view: DetailView }>) {
  const { schedule, amounts, wallet, attempt, setAttempt, error, cancelled } = view;
  const close = () => {
    if (wallet.busy || view.checking) return;
    view.setReviewOpen(false);
    if (!view.submitted) setAttempt(null);
  };
  return (
    <Sheet
      open={attempt !== null && view.reviewOpen}
      className={detailStyles.reviewSheet}
      onRequestClose={close}
      onClosed={() =>
        view.actionTrigger.current?.focus({ preventScroll: true })
      }
      labelledBy="vesting-action-review"
      hasCta
    >
      <SheetClose disabled={wallet.busy || view.checking} onClick={close} />
      <SheetHeading id="vesting-action-review" title={reviewTitle(attempt)} />
      <div className={detailStyles.review}>
        {attempt?.action !== "close" && <>
          <div className={detailStyles.payout}>
            <CoinMark coin={{ key: schedule.coin_type, coinType: schedule.coin_type, symbol: view.symbol, iconUrl: schedule.coin_icon_url }} size={44} />
            <div>
              <span>{wallet.wallet === schedule.beneficiary ? "You receive" : "Recipient gets"}</span>
              <strong>{amounts ? <LiveAmount view={view} part="releasable" label="beneficiary payout" compact={false} /> : "—"}</strong>
            </div>
          </div>
          <WalletRoute view={view} />
        </>}
        {attempt?.action === "cancel" && <div className={detailStyles.refund}>
          <div>Unvested refund<strong>{amounts ? <LiveAmount view={view} part="unvested" label="unvested refund" compact={false} /> : "—"}</strong></div>
          <div>Refund recipient<Identifier value={schedule.refund_recipient!} label="refund recipient address" /></div>
        </div>}
        <div className={detailStyles.gas}>
          <span>Network gas</span>
          <b>{attempt?.sponsor_reservation_id ? "Paid by Blast" : "Paid by your wallet"}</b>
          <span>Max gas</span>
          <strong>{formatVestingAmount(attempt?.gas_budget ?? "0", 9)} SUI</strong>
        </div>
        <div className={detailStyles.reviewId}>
          <span><LockIcon />Schedule</span><Identifier value={schedule.schedule_id} label="schedule ID" compact />
        </div>
        <p>
          {attempt?.action === "cancel"
            ? "Cancellation is permanent. Both amounts can change if more tokens unlock before confirmation."
            : attempt?.action === "close"
              ? "Closes the empty schedule. No tokens are transferred."
              : "You may receive more if tokens unlock before confirmation."}
        </p>
        {view.submitted ? <PendingConfirmation explorer={view.explorer} digest={attempt?.digest} /> : null}
        <ReviewOutcome error={error} cancelled={cancelled} />
      </div>
      <ReviewAction view={view} />
    </Sheet>
  );
}

/** A failure is an alert; a no in the wallet is a calm status on its own node, so it is announced. */
function ReviewOutcome({ error, cancelled }: Readonly<{ error: string | null; cancelled: string | null }>) {
  if (error) return <p className={styles.error} key="error" role="alert"><DiagnosticText message={error} /></p>;
  return cancelled ? <p className={styles.notice} key="cancelled" role="status">{cancelled}</p> : null;
}

function ReviewAction({ view }: Readonly<{ view: DetailView }>) {
  const { wallet, submitted, checking, attempt, confirm } = view;
  const { viewer } = wallet;
  const step = wallet.busy ? wallet.phase : null;
  return (
    <SheetCta>
      <MainAction
        verb={submitted ? "Check transaction status" : "Confirm in wallet"}
        working={checking && !wallet.busy ? "Checking transaction status…" : step}
        block={submitted || viewer.sessionPending ? null : walletBlock(wallet)}
        waiting={viewer.sessionPending || !viewer.signedIn || (!submitted && wallet.walletLoading)}
        terms={attempt?.digest}
        onPress={() => void confirm()}
      />
    </SheetCta>
  );
}

function ManageVestingActions({ view }: Readonly<{ view: DetailView }>) {
  const { schedule, preparing, wallet, prepare } = view;
  return (
    <>
      {" "}
      {schedule.status === "active" && schedule.refund_recipient ? (
        <CancelAction view={view} />
      ) : null}
      {schedule.status === "active" &&
      schedule.refund_recipient === null &&
      BigInt(schedule.released) === BigInt(schedule.total) ? (
        <KitButton
          size="lg"
          disabled={wallet.viewer.sessionPending || !wallet.viewer.signedIn || wallet.walletLoading || wallet.walletError || !wallet.wallet || preparing !== null || wallet.busy || view.attempt !== null}
          onClick={() => void prepare("close")}
        >
          <LoadingIndicator
            label="Preparing schedule closure"
            loading={preparing === "close"}
          >
            Close empty schedule
          </LoadingIndicator>
        </KitButton>
      ) : null}
    </>
  );
}

function cancellationExplanation({
  wallet,
  eligibility,
  read,
}: DetailView): ReactNode {
  if (wallet.viewer.sessionPending)
    return <SkeletonLine label="Checking cancellation permissions…" />;
  if (!wallet.viewer.signedIn)
    return "Sign in to check whether your wallet holds the cancellation key.";
  if (wallet.walletLoading)
    return <SkeletonLine label="Loading your wallet…" />;
  if (wallet.walletError)
    return "Your wallet couldn’t load. Try again before you cancel.";
  if (!wallet.wallet)
    return "Connect your wallet to check cancellation permissions.";
  if (read.isError)
    return "The schedule couldn’t load. Try again before you cancel.";
  if (eligibility.isPending || eligibility.isFetching)
    return <SkeletonLine label="Checking cancellation permissions…" />;
  if (eligibility.isError) return eligibility.error instanceof VestingCapabilityUnavailable ? eligibility.error.message : "Couldn’t check if you can cancel.";
  if (eligibility.data === undefined)
    return "Cancellation permissions are unknown.";
  return eligibility.data
    ? null
    : "This wallet cannot cancel this vesting.";
}

function cancellationVerified({ wallet, eligibility, read }: DetailView) {
  return wallet.viewer.signedIn &&
    !wallet.viewer.sessionPending &&
    !!wallet.wallet &&
    !wallet.walletLoading &&
    !wallet.walletError &&
    !eligibility.isError &&
    !eligibility.isPending &&
    eligibility.data === true &&
    !read.isError;
}

function CancelAction({ view }: Readonly<{ view: DetailView }>) {
  const { wallet, eligibility, preparing, prepare, attempt } = view;
  return (
    <>
      {cancellationVerified(view) ? (
        <KitButton
          size="lg" danger
          aria-describedby={eligibility.isFetching ? "vesting-cancel-explanation" : undefined}
          aria-busy={eligibility.isFetching}
          disabled={
            eligibility.isFetching ||
            preparing !== null ||
            wallet.busy ||
            attempt !== null
          }
          onClick={() => void prepare("cancel")}
        >
          <LoadingIndicator
            label="Preparing cancellation"
            loading={preparing === "cancel"}
          >
            Cancel vesting
          </LoadingIndicator>
        </KitButton>
      ) : null}
      {eligibility.isError && !(eligibility.error instanceof VestingCapabilityUnavailable) ? (
        <KitButton
          variant="text" size="sm"
          onClick={() => void eligibility.refetch()}
        >
          Try again
        </KitButton>
      ) : null}
    </>
  );
}
