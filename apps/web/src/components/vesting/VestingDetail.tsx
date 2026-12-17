"use client";
import { coinDisplayAlias } from "@blast/core/modules/social/portfolio/core-coins.ts";

import { actionClasses } from "#web/components/blast-ui/control-classes.ts";
import clsx from "clsx";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { vestingEligibilitySchema } from "@blast/core/modules/vesting/responses.ts";

import { VestingCapabilityUnavailable, retryVestingRead } from "./read-availability";

import { VestingSubmissionPendingError, VestingReviewRequiredError } from "./vesting-errors";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useQuery } from "@tanstack/react-query";
import { useCommitClock } from "#web/components/social/commit/commit-clock.ts";
import { useBoundaryClock } from "#web/components/social/use-boundary-clock.ts";
import { GatedAction } from "#web/components/social/SignInGate.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import {
  Sheet,
  SheetCta,
  SheetHeading,
} from "#web/components/blast-ui/Sheet.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { EXPLORER_NAMES, explorerAccountUrl, explorerObjectUrl, explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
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
import { useVestingAccountState, vestingAccountKey } from "./use-account-state";
import { VestingShare } from "#web/components/blast-ui/blocks/vesting/VestingCard.tsx";
import { AllocationBar } from "#web/components/blast-ui/blocks/vesting/CoinVesting.tsx";
import { RiskBadge } from "#web/components/blast-ui/blocks/vesting/VestingList.tsx";
import { ScheduleIcon, LockIcon } from "#web/components/blast-ui/kit/icons.tsx";
import { ExternalIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { CloseIcon } from "#web/components/blast-ui/kit/icons-overlay.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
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
        throw new VestingCapabilityUnavailable("Cancellation-key indexing is unavailable. This schedule is readable, but cancellation authority cannot be verified yet.");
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
          { href: explorerTransactionUrl(explorer, result.digest) ?? undefined },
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
            showInitial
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
          {scheduleUrl ? <KitButtonLink size="lg" variant="text" href={scheduleUrl} title={`Open this schedule on ${EXPLORER_NAMES[view.explorer]}`}
            target="_blank" rel="noopener noreferrer" icon={<ExternalIcon />}><span>View on explorer</span></KitButtonLink> : null}
          <VestingShare schedule={schedule} symbol={symbol} now={view.now} />
          {view.submitted && view.attempt && !view.reviewOpen ? (
            <Button
              variant="primary"
              type="button"
              onClick={() => void view.prepare(view.attempt!.action)}
            >
              Check transaction status
            </Button>
          ) : null}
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
  const phone = usePhoneLayout();
  const { schedule, amounts, unlock } = view;
  if (unlock !== null && schedule.status !== "canceled") {
    return (
      <section className={detailStyles.overview}>
        <div className={clsx(detailStyles.overviewTop, detailStyles.single)}>
          <OneTimeRelease schedule={schedule} now={view.now} unlock={unlock} symbol={view.symbol} />
          <div className={clsx("card", styles.panel, detailStyles.claimPane)}>
            <VestingActions phone={false} view={view} />
          </div>
        </div>
        <ScheduleManagement view={view} />
        <ScheduleDetails view={view} />
      </section>
    );
  }
  return (
    <section className={detailStyles.overview}>
      <div className={detailStyles.overviewTop}>
        <div className={clsx("card", styles.panel, detailStyles.claimPane)}>
          <div className={detailStyles.currentState}>
            <RiskBadge row={schedule} />
            {schedule.status !== "canceled" && <h2>
              {scheduleState(schedule, view.now).replace(
                " · claim available",
                "",
              )}
            </h2>}
          </div>
          <VestingActions phone={phone} view={view} />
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
            <div className={clsx("card", detailStyles.settlement)}>
              <h2>Refunded</h2>
              <strong><DisplayAmount view={view} value={schedule.refunded} label="refunded amount" /></strong>
              <p>Accrued tokens went to the recipient. The rest went to the refund wallet.</p>
              {unlock !== null && <p>Planned unlock <ExactDate value={unlock} clock /></p>}
              {view.bounds && <p>{unlock === null && "The chart shows the original projection. "}No more releases are due.</p>}
            </div>
          )}
          {view.bounds && unlock === null ? (
            <div className={clsx("card", styles.panel, detailStyles.timing)}>
              {!phone ? <NextUnlock view={view} /> : null}
              <ScheduleProgress view={view} />
              <ScheduleFacts view={view} />
            </div>
          ) : null}
          <ScheduleManagement view={view} />
          <ScheduleDetails view={view} />
        </div>
      </div>
      {view.bounds && unlock === null ? (
        <div className={clsx("card", styles.panel, detailStyles.chartCard)}>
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

function Activity({ view }: Readonly<{ view: DetailView }>) {
  const { read } = view;
  if (!read.data.events.length) return null;
  const names: Record<string, string> = {
    created: "Vesting created",
    claimed: "Coins claimed",
    canceled: "Vesting canceled",
    closed: "Schedule closed",
  };
  const events = (
    <>
      {read.data.events.length === 100 ? (
        <p>Showing the 100 most recent events.</p>
      ) : null}
      {read.data.events.map((event) => {
        const href = explorerTransactionUrl(view.explorer, event.digest);
        return (
          <div className={detailStyles.event} key={event.event_id}>
            <div>
              <b>{names[event.kind] ?? event.kind}</b>
              <ExactDate value={event.timestamp_ms} clock />
            </div>
            {href ? <TransactionLink href={href} /> : null}
          </div>
        );
      })}
    </>
  );
  return read.data.events.length === 1 ? events : (
    <Disclosure title={read.data.events.length === 100 ? "Recent activity" : `Activity (${read.data.events.length})`}>
      <div className={detailStyles.history} role="region" aria-label="Vesting transactions" tabIndex={0}>{events}</div>
    </Disclosure>
  );
}

function claimExplanation(view: DetailView): ReactNode {
  const { schedule, amounts, wallet, preparing, read, attempt } = view;
  if (schedule.status !== "active")
    return `This schedule is ${schedule.status}. No claim can be made.`;
  if (wallet.busy) return wallet.phase;
  if (preparing !== null)
    return "Preparing your transaction. Other actions are temporarily unavailable.";
  if (attempt)
    return "A transaction is open for review. Complete or dismiss it before preparing another.";
  if (read.isError)
    return "Unable to refresh the schedule. Retry before preparing a claim.";
  if (!amounts)
    return "The release data is unavailable. Claiming is disabled until it can be verified.";
  if (amounts.releasable === BigInt(0)) return noClaimMessage(view);
  return walletClaimMessage(view);
}
function noClaimMessage({ amounts, next, unlock }: DetailView): ReactNode {
  if (unlock !== null && next) return null;
  if (!next)
    return "All funds have been claimed. No further releases are scheduled.";
  const reason =
    amounts?.vested === BigInt(0)
      ? "Nothing to claim yet. First release"
      : "All unlocked funds have been claimed. Next release";
  return <>{reason}: <ExactDate value={next.time} />.</>;
}
function walletClaimMessage({ wallet, schedule }: DetailView): ReactNode {
  if (wallet.viewer.sessionPending)
    return <SkeletonLine label="Checking your sign-in…" />;
  if (!wallet.viewer.signedIn)
    return "Sign in with the beneficiary’s wallet to claim.";
  if (wallet.walletLoading)
    return <SkeletonLine label="Checking your Blast wallet…" />;
  if (wallet.walletError)
    return "Your wallet could not be loaded. Retry the wallet check.";
  if (!wallet.wallet)
    return "Your Blast wallet is not ready. Reconnect it before claiming.";
  if (wallet.wallet !== schedule.beneficiary)
    return "To claim through Blast, use the beneficiary’s wallet.";
  return "";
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

/** The claim box: its amount, button and note follow the live amounts. */
function VestingActions({ phone, view: page }: Readonly<{ phone: boolean; view: DetailView }>) {
  const view = { ...page, amounts: useLiveAmounts(page) };
  const { amounts, wallet, read, error, attempt } = view;
  const explanation = claimExplanation(view);
  return (
    <div className={detailStyles.claim}>
      <h3><ScheduleIcon name="ready" />Available to claim</h3>
      {amounts ? (
        <div className={detailStyles.claimAmount} data-ready={amounts.releasable > BigInt(0) || undefined}>
          <DisplayAmount
            view={view}
            value={amounts.releasable}
            label="claimable amount"
            compact
          />
        </div>
      ) : null}
      {phone && view.bounds ? <NextUnlock view={view} /> : null}
      <WalletRoute view={view} />
      <ClaimAction
        view={view}
        describedBy={explanation ? "vesting-claim-explanation" : undefined}
      />
      {explanation ? (
        <p id="vesting-claim-explanation" role="status">
          {explanation}
        </p>
      ) : null}
      {wallet.walletError ? (
        <ButtonBase
          look="smallGhost"
          onClick={() => void wallet.retryWallet()}
        >
          Retry wallet check
        </ButtonBase>
      ) : null}
      {read.isError ? (
        <>
          <p>Displaying the last confirmed schedule.</p>
          <ButtonBase
            look="smallGhost"
            onClick={() => void read.refetch()}
          >
            Retry schedule
          </ButtonBase>
        </>
      ) : null}
      <ClaimGas view={view} />
      {error && !attempt ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ClaimGas({ view: { amounts, wallet } }: Readonly<{ view: DetailView }>) {
  if (!amounts || amounts.releasable <= BigInt(0)) return null;
  if (wallet.fee === "sponsored") return <p>Gas covered by Blast</p>;
  if (wallet.fee === "wallet") return <p>Network gas paid in SUI</p>;
  return null;
}

function ScheduleDetails({ view }: Readonly<{ view: DetailView }>) {
  const { schedule, wallet } = view;
  return (
    <section className={clsx("card", styles.panel, detailStyles.technical)}>
      <Activity view={view} />
      <Disclosure title="Contract details">
        <dl>
          <div>
            <dt>Network</dt>
            <dd>Sui Mainnet · All times UTC</dd>
          </div>
          <div>
            <dt>{schedule.creator === schedule.beneficiary ? "Creator & recipient" : "Recipient"}</dt>
            <dd><Identifier compact value={schedule.beneficiary} label="beneficiary address" href={explorerAccountUrl(view.explorer, schedule.beneficiary) ?? undefined} explorer={EXPLORER_NAMES[view.explorer]} /></dd>
          </div>
          <div>
            <dt>Schedule ID</dt>
            <dd>
              <Identifier
                compact
                value={schedule.schedule_id}
                label="schedule ID"
                href={explorerObjectUrl(view.explorer, schedule.schedule_id) ?? undefined}
                explorer={EXPLORER_NAMES[view.explorer]}
              />
            </dd>
          </div>
          <div>
            <dt>Coin type</dt>
            <dd>
              <Identifier value={schedule.coin_type} label="coin type" />
            </dd>
          </div>
          {schedule.refund_recipient ? (
            <div>
              <dt>Refund recipient</dt>
              <dd>
                <Identifier
                  value={schedule.refund_recipient}
                  label="refund recipient address"
                  isWallet={wallet.wallet === schedule.refund_recipient}
                />
              </dd>
            </div>
          ) : null}
        </dl>
      </Disclosure>
    </section>
  );
}

function ScheduleManagement({ view }: Readonly<{ view: DetailView }>) {
  const { schedule } = view;
  if (schedule.status !== "active") return null;
  if (!schedule.refund_recipient && schedule.released !== schedule.total) return null;
  const explanation = schedule.refund_recipient ? cancellationExplanation(view) : null;
  return (
    <section className={clsx("card", styles.panel, detailStyles.management)}>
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
      <IconButton className={detailStyles.reviewClose} tone="raised" size="lg" aria-label="Close" disabled={wallet.busy || view.checking} onClick={close}>
        <CloseIcon />
      </IconButton>
      <SheetHeading id="vesting-action-review" title={reviewTitle(attempt)} />
      <div className={detailStyles.review}>
        {attempt?.action !== "close" && <>
          <div className={detailStyles.payout}>
            <CoinMark showInitial coin={{ key: schedule.coin_type, coinType: schedule.coin_type, symbol: view.symbol, iconUrl: schedule.coin_icon_url }} size={44} />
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
        {view.submitted ? (
          <p role="status">
            Confirmation is pending. Check the original transaction before
            preparing another.{" "}
            <a
              href={attempt?.digest ? explorerTransactionUrl(view.explorer, attempt.digest) ?? undefined : undefined}
              target="_blank"
              rel="noreferrer"
            >
              View transaction ↗
            </a>
          </p>
        ) : null}
        <ReviewOutcome error={error} cancelled={cancelled} />
      </div>
      <ReviewAction view={view} />
    </Sheet>
  );
}

/** A failure is an alert; a no in the wallet is a calm status on its own node, so it is announced. */
function ReviewOutcome({ error, cancelled }: Readonly<{ error: string | null; cancelled: string | null }>) {
  if (error) return <p className={styles.error} key="error" role="alert">{error}</p>;
  return cancelled ? <p className={styles.notice} key="cancelled" role="status">{cancelled}</p> : null;
}

function ReviewAction({ view }: Readonly<{ view: DetailView }>) {
  const { wallet, confirm } = view;
  return (
    <SheetCta>
      <ButtonBase
        look="primary"
        disabled={
          wallet.busy || view.checking || wallet.viewer.sessionPending || !wallet.viewer.signedIn ||
          (!view.submitted && (wallet.walletLoading || wallet.walletError || !wallet.wallet))
        }
        onClick={() => void confirm()}
      >
        <LoadingIndicator
          label={wallet.busy ? wallet.phase : "Checking transaction status"}
          loading={wallet.busy || view.checking}
        >
          {view.submitted ? "Check transaction status" : "Confirm in wallet"}
        </LoadingIndicator>
      </ButtonBase>
    </SheetCta>
  );
}

function ClaimAction({ view, describedBy }: Readonly<{ view: DetailView; describedBy?: string }>) {
  const { wallet, schedule, amounts, preparing, prepare, read, attempt } = view;
  const available =
    schedule.status === "active" &&
    amounts !== null &&
    amounts.releasable > BigInt(0) &&
    !read.isError;
  if (available && !wallet.viewer.sessionPending && !wallet.viewer.signedIn)
    return (
      <GatedAction className={clsx("btn btn-primary", styles.block)}>
        Sign in to claim
      </GatedAction>
    );
  const eligible =
    wallet.viewer.signedIn &&
    !wallet.viewer.sessionPending &&
    available &&
    !wallet.walletLoading &&
    !wallet.walletError &&
    wallet.wallet === schedule.beneficiary;
  return (
    <ButtonBase
      className={clsx(actionClasses.primary, styles.block)}
      aria-describedby={describedBy}
      disabled={
        !eligible || preparing !== null || wallet.busy || attempt !== null
      }
      onClick={() => void prepare("claim")}
    >
      <LoadingIndicator label="Preparing claim" loading={preparing === "claim"}>
        Claim vested coins
      </LoadingIndicator>
    </ButtonBase>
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
        <ButtonBase
          className={clsx(actionClasses.ghost, styles.secondary, detailStyles.secondary)}
          disabled={wallet.viewer.sessionPending || !wallet.viewer.signedIn || wallet.walletLoading || wallet.walletError || !wallet.wallet || preparing !== null || wallet.busy || view.attempt !== null}
          onClick={() => void prepare("close")}
        >
          <LoadingIndicator
            label="Preparing schedule closure"
            loading={preparing === "close"}
          >
            Close empty schedule
          </LoadingIndicator>
        </ButtonBase>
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
    return "Your wallet could not be loaded. Retry the wallet check before canceling.";
  if (!wallet.wallet)
    return "Connect your wallet to check cancellation permissions.";
  if (read.isError)
    return "Retry the schedule refresh before preparing a cancellation.";
  if (eligibility.isPending || eligibility.isFetching)
    return <SkeletonLine label="Checking cancellation permissions…" />;
  if (eligibility.isError) return eligibility.error instanceof VestingCapabilityUnavailable ? eligibility.error.message : "Unable to check cancellation permissions.";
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
        <ButtonBase
          className={clsx(actionClasses.ghost, styles.secondary, detailStyles.destructive)}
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
        </ButtonBase>
      ) : null}
      {eligibility.isError && !(eligibility.error instanceof VestingCapabilityUnavailable) ? (
        <ButtonBase
          look="smallGhost"
          onClick={() => void eligibility.refetch()}
        >
          Retry authority check
        </ButtonBase>
      ) : null}
    </>
  );
}
