import clsx from "clsx";
import { CoinMark } from "../../CoinMark.tsx";
import { Collapse } from "../../Collapse.tsx";
import { SmoothHeight } from "../../kit/form-motion.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import type { VestingCoin } from "./CreationReview.tsx";
import {
  formatVestingAmount,
  type CreateVesting,
} from "@blast/core/modules/vesting/model.ts";
import {
  amountAtoms,
  createSchedule,
  linearReleaseSummary,
  type CreationInput,
} from "#web/lib/vesting/creation-model.ts";
import { compactVestingAmount, summaryDate } from "#web/lib/vesting/creation-display.ts";
import { VestingChart } from "#web/components/blast-ui/blocks/vesting/VestingChart.tsx";
import styles from "#web/components/blast-ui/blocks/vesting/Vesting.module.css";
import createStyles from "#web/components/blast-ui/blocks/vesting/Creation.module.css";

const ZERO_ATOMS = 0n;

function summaryOf(
  draft: CreationInput,
  coin: VestingCoin | null,
) {
  let total: bigint | null = null;
  let schedule: CreateVesting["schedule"] | null = null;
  const amount = (value: bigint) =>
    `${formatVestingAmount(value, coin?.decimals ?? 0)} ${coin?.metadataAvailable === false ? "atoms" : (coin?.symbol ?? "")}`;
  try {
    if (coin) {
      total = amountAtoms(draft.total, coin.decimals);
      schedule = createSchedule(draft, total);
    }
  } catch {
    /* Missing or invalid fields never produce invented dates. */
  }
  const linear =
    schedule?.kind === "linear" && total
      ? linearReleaseSummary(schedule, total)
      : null;
  let first = "Complete schedule";
  let final = "Complete schedule";
  if (linear) {
    first = summaryDate(linear.start);
    final = summaryDate(linear.final);
  } else if (schedule?.kind === "checkpoints") {
    first = summaryDate(schedule.checkpoints[0]!.timestamp_ms);
    final = summaryDate(schedule.checkpoints.at(-1)!.timestamp_ms);
  }
  return {
    customCount:
      schedule?.kind === "checkpoints" ? schedule.checkpoints.length : null,
    compact:
      total !== null && coin
        ? `${compactVestingAmount(total, coin.decimals)} ${coin.symbol}`
        : "Set an amount",
    totalLabel: total !== null ? amount(total) : "Set an amount",
    linear,
    schedule,
    total,
    first,
    final,
    amount,
  };
}
function schedulePattern(draft: CreationInput, { linear }: ReturnType<typeof summaryOf>) {
  if (draft.kind === "linear") {
    return linear && linear.first === linear.final ? "Single release" : "Linear · continuous";
  }
  return `${draft.releases.length} release date${draft.releases.length === 1 ? "" : "s"}`;
}

export function LiveSummary({
  draft,
  coin,
}: Readonly<{
  draft: CreationInput;
  coin: VestingCoin | null;
}>) {
  const summary = summaryOf(draft, coin);
  const recipient =
    /^0x[\da-f]{64}$/i.test(draft.beneficiary.trim()) &&
    !/^0x0{64}$/i.test(draft.beneficiary.trim())
      ? `${draft.beneficiary.slice(0, 8)}…${draft.beneficiary.slice(-6)}`
      : "Add recipient";
  const single =
    summary.first === summary.final && summary.first !== "Complete schedule";
  return (
    <>
      <div className={createStyles.summaryHeading}>
        <h2>Your vesting</h2>
        <span>Sui Mainnet · All times UTC</span>
      </div>
      <div className={createStyles.summaryAmount}>
        {coin && <CoinMark showInitial coin={coin} size={34} />}
        <SummaryAmount compact={summary.compact} exact={summary.totalLabel} />
      </div>
      <p>Locked in full at creation</p>
      <SmoothHeight>
        <dl className={styles.details}>
          <div>
            <dt>Recipient</dt>
            <dd>{recipient}</dd>
          </div>
          <div>
            <dt>Schedule</dt>
            <dd>{schedulePattern(draft, summary)}</dd>
          </div>
          <div>
            <dt>
              {draft.kind === "linear"
                ? "Vesting starts"
                : single
                  ? "Release date"
                  : "First release"}
            </dt>
            <dd>{summary.first}</dd>
          </div>
          {!single ? (
            <div>
              <dt>
                {draft.kind === "linear" ? "Fully vested" : "Final release"}
              </dt>
              <dd>{summary.final}</dd>
            </div>
          ) : null}
          <div>
            <dt>Cancellation</dt>
            <dd>{draft.cancelable ? "Allowed" : "Irrevocable"}</dd>
          </div>
        </dl>
      </SmoothHeight>
      <CancellationSummary draft={draft} />
      <SmoothHeight>
        <div className={createStyles.desktopPreview}>
          {summary.schedule && summary.total !== null ? (
            <VestingChart
              schedule={{ terms: summary.schedule, total: String(summary.total) }}
            />
          ) : null}
          <ReleaseExplanation
            summary={summary}
            cliffDays={draft.cliffDays}
          />
        </div>
      </SmoothHeight>
    </>
  );
}
function SummaryAmount({ compact, exact }: Readonly<{ compact: string; exact: string }>) {
  if (compact === exact) return compact;
  return <CopyValue label="vesting amount" value={exact}>{compact}</CopyValue>;
}

function ReleaseExplanation({
  summary,
  cliffDays,
}: Readonly<{
  summary: ReturnType<typeof summaryOf>;
  cliffDays: string;
}>) {
  const { linear, amount } = summary;
  if (!linear) return null;
  return (
    <div className={createStyles.scheduleNote}>

      {BigInt(cliffDays.trim() || "0") > ZERO_ATOMS ? (
        <p>
          Cliff ends {summaryDate(linear.cliffEnd)}
        </p>
      ) : null}
      <p>
        First claimable: {amount(linear.firstAmount)} on{" "}
        {summaryDate(linear.first)}.
      </p>
    </div>
  );
}

function CancellationSummary({ draft }: Readonly<{ draft: CreationInput }>) {
  return (
    <Collapse open={draft.cancelable} keepMounted={false}><dl className={clsx(styles.details, createStyles.cancellationFacts)}>
      <div>
        <dt>Refund wallet</dt>
        <dd>
          {draft.refund
            ? `${draft.refund.slice(0, 8)}…${draft.refund.slice(-6)}`
            : "Add refund wallet"}
        </dd>
      </div>
      <div>
        <dt>Who can cancel</dt>
        <dd>
          {draft.capRecipient
            ? `${draft.capRecipient.slice(0, 8)}…${draft.capRecipient.slice(-6)}`
            : "Choose authority"}
        </dd>
      </div>
    </dl></Collapse>
  );
}
