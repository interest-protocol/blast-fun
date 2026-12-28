"use client";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import type { ReactNode } from "react";
import { PendingPanel } from "../../PendingPanel.tsx";
import { EmptyState } from "../../EmptyState.tsx";
import { VestedWallets } from "../coin/vested-wallets.ts";
import { lockedRecipients, coinSummary, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { LiveFigureCue } from "../../LiveFigureCue.tsx";
import { KitButton, KitButtonLink } from "../../kit/KitButton.tsx";
import { LockIcon, ScheduleIcon } from "../../Icons.tsx";
import { VestingList } from "./VestingList.tsx";
import { useShellPrefs } from "../../use-shell-prefs.ts";
import styles from "./CoinVesting.module.css";

type Figures = Readonly<{
  rows: readonly DirectoryRow[]; now: bigint; partial: boolean;
  aggregate?: { made: boolean; receives: boolean; remaining: string };
}>;

/** Parts of the outstanding allocation, never the circulating supply. */
export function AllocationBar({ locked, ready, paid = BigInt(0) }: Readonly<{ locked: bigint; ready: bigint; paid?: bigint }>) {
  const total = locked + ready + paid;
  if (!total) return null;
  const x = (n: bigint) => Number(n * BigInt(10000) / total);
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

function CoinFigures({ first, summary, aggregate }: Readonly<{
  first: DirectoryRow;
  summary: ReturnType<typeof coinSummary>;
  aggregate: Figures["aggregate"];
}>) {
  const format = (atoms: bigint | string) => compactVestingAmount(atoms, first.coin_decimals);
  if (!summary) return aggregate ? <span className={styles.figures}>
    <span><ScheduleIcon name="total" /><b>{format(aggregate.remaining)}</b> unclaimed</span>
  </span> : null;
  const ready = format(summary.ready);
  return <>
    <span className={styles.figures}>
      <span><b>{format(summary.locked)}</b> locked</span>
      <span className={styles.ready}><ScheduleIcon name="ready" />
        <LiveFigureCue tradeId={String(summary.ready)} value={ready}><b>{ready}</b></LiveFigureCue> ready
      </span>
    </span>
    <AllocationBar {...summary} />
  </>;
}

function hasOutstanding(summary: ReturnType<typeof coinSummary>, partial: boolean, aggregate: Figures["aggregate"]) {
  if (partial) return aggregate?.remaining !== "0";
  return summary && (summary.locked || summary.ready);
}

export function CoinVestingSummary({ rows, now, partial, aggregate, open }: Figures & { open?: () => void }) {
  const first = rows[0];
  const summary = partial ? null : coinSummary(rows, now);
  const roles = partial ? aggregate : summary;
  if (!first || !hasOutstanding(summary, partial, aggregate)) return null;
  const content = <span className={styles.strip} data-layout-inset="">
    <LockIcon className={styles.lock} />
    <span className={styles.stats}>
      <span className={styles.title}>
        <strong>Vested</strong>
        {roles && <DevRole {...roles} />}
        {partial && <span className={styles.coverage}>{open ? "Tags cover " : ""}{rows.length} loaded schedules</span>}
      </span>
      <CoinFigures first={first} summary={summary} aggregate={aggregate} />
    </span>
    {open && <ScheduleIcon name="open" />}
  </span>;
  return open ? <KitButton className={styles.jump} block wrap variant="text" size="lg" onClick={open}>{content}</KitButton> : content;
}

export function CoinSchedules({ wallet, ...figures }: Figures & { wallet: string | null }) {
  const hidden = useShellPrefs().amountsHidden;
  return <>
    <CoinVestingSummary {...figures} />
    <VestingList rows={figures.rows} now={figures.now} wallet={wallet} hidden={hidden} onCoin />
  </>;
}

export function VestingPanel({ open, children, vestCoin, wallet, error, pending, moreFailed, loading, retry, more, ...figures }: Figures & Readonly<{
  vestCoin?: { coinType: string; symbol: string };
  open?: () => void; children?: ReactNode; wallet: string | null; error?: boolean; pending?: boolean;
  moreFailed?: boolean; loading?: boolean; retry?: () => void; more?: () => void;
}>) {
  const { rows, now } = figures;
  if (open) return <VestedWallets.Provider value={lockedRecipients(error ? [] : rows, now)}>
    {!error && <CoinVestingSummary {...figures} open={open} />}
    {children}
  </VestedWallets.Provider>;
  if (error && !moreFailed) return <EmptyState title="Vestings unavailable" action={<KitButton onClick={retry}>Retry</KitButton>} />;
  if (pending) return <PendingPanel label="Loading vestings" />;
  if (!rows.length) return <EmptyState title="No Blast vestings" action={vestCoin &&
    <KitButtonLink variant="primary" prefetch={false} href={"/vesting/new?coin=" + encodeURIComponent(vestCoin.coinType)}>
      Vest {vestCoin.symbol}
    </KitButtonLink>} />;
  return <>
    <CoinSchedules {...figures} wallet={wallet} />
    {figures.partial && <KitButton size="lg" loading={!!loading} loadingLabel="Loading schedules" onClick={more}>
      {moreFailed ? "Retry loading more" : "Load more"}
    </KitButton>}
  </>;
}
