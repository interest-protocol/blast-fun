"use client";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { coinSummary, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { LiveFigureCue } from "../../LiveFigureCue.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { LockIcon, ScheduleIcon } from "../../kit/icons.tsx";
import { VestingList } from "./VestingList.tsx";
import styles from "./CoinVesting.module.css";

type Figures = Readonly<{
  rows: readonly DirectoryRow[]; now: bigint; partial: boolean;
  aggregate?: { made: boolean; receives: boolean; remaining: string };
}>;

/** Parts of the outstanding allocation, never the circulating supply. */
export function AllocationBar({ locked, ready, paid = 0n }: Readonly<{ locked: bigint; ready: bigint; paid?: bigint }>) {
  const total = locked + ready + paid;
  if (!total) return null;
  const x = (n: bigint) => Number(n * 10000n / total);
  return <svg className={styles.bar} aria-hidden="true" viewBox="0 0 10000 10" preserveAspectRatio="none">
    <rect width="10000" height="10" fill="var(--pink-accent)" />
    <rect width={x(paid + ready)} height="10" fill="var(--up)" />
    <rect width={x(paid)} height="10" fill="var(--ink-2)" />
  </svg>;
}

function DevRole({ made, receives }: Readonly<{ made: boolean; receives: boolean }>) {
  if (!made && !receives) return null;
  return <span className={styles.dev}>
    DEV {made && receives ? "⇄" : made ? "→" : "←"}
    <span className="sr">{made && receives ? "creates and receives" : made ? "creates" : "receives"}</span>
  </span>;
}

export function CoinVestingSummary({ rows, now, partial, aggregate, open }: Figures & { open?: () => void }) {
  const first = rows[0];
  const summary = partial ? null : coinSummary(rows, now);
  const roles = partial ? aggregate : summary;
  if (!first || (!partial && !summary) || (partial && aggregate?.remaining === "0") || (summary && !summary.locked && !summary.ready)) return null;
  const format = (atoms: bigint | string) => compactVestingAmount(atoms, first.coin_decimals);
  const amount = summary ? format(summary.locked) : aggregate ? format(aggregate.remaining) : null;
  const content = <span className={styles.strip}>
    <LockIcon className={styles.lock} />
    <span className={styles.stats}>
      <span className={styles.title}>
        <strong>Vested</strong>
        {roles && <DevRole {...roles} />}
        {partial && <span className={styles.coverage}>{open ? "Tags cover " : ""}{rows.length} loaded schedules</span>}
      </span>
      <span className={styles.figures}>
        {amount && <span>{!summary && <ScheduleIcon name="total" />}<b>{amount}</b> {summary ? "locked" : "unclaimed"}</span>}
        {summary && <span className={styles.ready}><ScheduleIcon name="ready" />
          <LiveFigureCue tradeId={String(summary.ready)} value={format(summary.ready)}><b>{format(summary.ready)}</b></LiveFigureCue> ready
        </span>}
      </span>
      {summary && <AllocationBar {...summary} />}
    </span>
    {open && <ScheduleIcon name="open" />}
  </span>;
  return open ? <KitButton className={styles.jump} block wrap variant="text" size="lg" onClick={open}>{content}</KitButton> : content;
}

export function CoinSchedules({ wallet, ...figures }: Figures & { wallet: string | null }) {
  return <>
    <CoinVestingSummary {...figures} />
    <VestingList rows={figures.rows} now={figures.now} wallet={wallet} onCoin />
  </>;
}
