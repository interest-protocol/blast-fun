"use client";

import clsx from "clsx";
import type { ReactNode } from "react";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import { directoryAmounts, lockState, ownSchedule, payable, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { YEAR, freed, lockedAt, lockingRows, nextRelease } from "#web/lib/vesting/locked-curve.ts";
import { EmptyState } from "../../EmptyState.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { PendingPanel } from "../../PendingPanel.tsx";
import { KitButton, KitButtonLink } from "../../kit/KitButton.tsx";
import { usePhoneLayout, useShellPrefs } from "../../use-shell-prefs.ts";
import { PersonCell, type Person } from "../coin/PersonCell.tsx";
import { TabFigures } from "../coin/TabFigures.tsx";
import { figuresOf, NONE, onDay, wordsFor, type Shared, type VestedCoin, type Words } from "./coin-vesting.ts";
import { LockedCurve } from "./LockedCurve.tsx";
import { RiskBadge } from "./VestingList.tsx";
import table from "../coin/PeopleTable.module.css";
import styles from "./CoinVesting.module.css";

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

/** What all of them lock together, when the next part comes free, and the line down to nothing. */
function Totals({ rows, nowMs, words: { say, share } }: Readonly<{ rows: readonly DirectoryRow[]; nowMs: number; words: Words }>) {
  const ticks = usePhoneLayout() ? 4 : 5;
  const locked = lockedAt(rows, nowMs);
  const next = nextRelease(rows, nowMs);
  const part = share(locked);
  return <>
    <TabFigures figures={[
      { label: "Locked now", value: say(locked) },
      ...(part ? [{ label: "Of supply", value: part }] : []),
      ...(next ? [{ label: next.at === null ? "Unlocks each day" : `Unlocks ${onDay(next.at, nowMs)}`, value: say(next.amount) }] : []),
      { label: "Next 12 months", value: say(freed(rows, nowMs, nowMs + YEAR)) },
    ]} />
    <LockedCurve rows={rows} nowMs={nowMs} say={say} share={share} ticks={ticks} />
  </>;
}

/** Who a schedule pays, as every tab of the coin's table names them. */
export type Beneficiaries = ReadonlyMap<string, Omit<Person, "wallet">>;

type Observe = (row: HTMLElement | null) => (() => void) | undefined;

function Row({ row, rank, person, observe, ...shared }: Shared & Readonly<{ row: DirectoryRow; rank: number; observe: Observe | undefined; person: Omit<Person, "wallet"> | undefined }>) {
  const { nowMs, wallet } = shared;
  const { locked, share, unlocked, claimable, next, ends } = figuresOf(row, shared);
  const href = vestingPath(row.schedule_id), claim = payable(row, wallet, BigInt(nowMs));
  const over = row.status !== "active" || row.total === row.released;
  return <li ref={observe} className={clsx(table.row, styles.row)} data-stat={row.schedule_id} data-over={over || undefined}>
    <span className={table.rank}>{rank}</span>
    <span className={clsx(table.who, styles.who)}>
      <PersonCell profile={null} {...person} wallet={row.beneficiary} name={row.beneficiary === wallet ? "You" : person?.name} />
      {/* Most can't be taken back. One that can, or that ended, says so. */}
      {lockState(row) !== "Irrevocable" && <RiskBadge row={row} />}
    </span>
    <span className={clsx(table.value, table.end)}><span className="sr-only">Locked </span><b>{locked}</b></span>
    <span className={clsx(styles.share, table.end)}><span className="sr-only">Of supply </span>{share}</span>
    <span className={clsx(styles.unlocked, table.end)}><span className="sr-only">Unlocked </span>{unlocked}</span>
    <span className={clsx(styles.ready, table.end)}><span className="sr-only">To claim </span>{claimable ?? NONE}</span>
    <span className={clsx(styles.next, table.end)}>{claim ? <KitButtonLink className={styles.claim} href={href} size="sm">Claim</KitButtonLink>
      : <><span className="sr-only">Next release </span>{next ? <>{next.amount} <span className={table.at}>{next.when}</span></> : NONE}</>}</span>
    <span className={clsx(styles.ends, table.end)}><span className="sr-only">Ends </span>{ends}</span>
    <span className={table.line}>{unlocked} unlocked{claimable ? ` · ${claimable} to claim` : next && ` · next ${next.amount} ${next.when}`}</span>
    <IntentLink className={styles.open} href={href} aria-label="Open this vesting" />
  </li>;
}

const HEADS = [["who", "Belongs to"], ["value", "Locked"], ["share", "Supply"], ["unlocked", "Unlocked"], ["ready", "To claim"], ["next", "Next release"], ["ends", "Ends"]] as const;

function Rows({ rows, people, observe, ...shared }: Shared & Readonly<{ rows: readonly DirectoryRow[]; people: Beneficiaries; observe: Observe | undefined }>) {
  return <div className={clsx(table.people, styles.table)}>
    <div className={clsx(table.head, styles.row, styles.head)} aria-hidden="true">
      <span className={table.rank}>#</span>
      {HEADS.map(([key, label]) => <span key={key} className={key === "who" ? table.who : clsx(styles[key as keyof typeof styles], table.end)}>{label}</span>)}
    </div>
    <ol className={table.list} aria-label="Vestings">{rows.map((row, i) => <Row key={row.schedule_id} row={row} rank={i + 1} person={people.get(row.beneficiary)} observe={observe} {...shared} />)}</ol>
  </div>;
}

/** Largest still locked first; those that lock nothing any more come last. */
function byLocked(rows: readonly DirectoryRow[], now: bigint): readonly DirectoryRow[] {
  const locked = new Map(rows.map(row => [row, directoryAmounts(row, now)?.unvested ?? 0n]));
  return [...rows].sort((a, b) => locked.get(b)! > locked.get(a)! ? 1 : locked.get(b)! < locked.get(a)! ? -1 : 0);
}

/** The schedules whose amounts are hidden from the reader: their own, or one they made, while they hide theirs. */
function useHides(wallet: string | null, own: ((address: string) => boolean) | undefined) {
  const { amountsHidden } = useShellPrefs();
  return (row: DirectoryRow) => amountsHidden && (ownSchedule(row, wallet) || !!own?.(row.beneficiary) || (row.creator !== null && !!own?.(row.creator)));
}

/** Some of a coin's vestings, without what they come to. */
export function VestingRows({ rows, now, coin, wallet, own, ...list }: Readonly<{
  rows: readonly DirectoryRow[]; now: bigint; people: Beneficiaries; coin: VestedCoin; wallet: string | null; own?: (address: string) => boolean; observe?: Observe;
}>) {
  const hides = useHides(wallet, own);
  return <Rows rows={byLocked(rows, now)} nowMs={Number(now)} words={wordsFor(coin)} wallet={wallet} hides={hides} observe={list.observe} people={list.people} />;
}

/** What some schedules lock together, as one figure: null while a part of it is not known. */
export function useLockedFigure(rows: readonly DirectoryRow[] | null, { now, coin, wallet, own }: Readonly<{ now: bigint; coin: VestedCoin; wallet: string | null; own?: (address: string) => boolean }>): ReactNode {
  const hides = useHides(wallet, own), locking = rows && lockingRows(rows, now);
  if (!locking) return null;
  if (!locking.length) return "None";
  if (locking.some(hides)) return HIDDEN_AMOUNT;
  const { say, share } = wordsFor(coin), locked = lockedAt(locking, Number(now)), part = share(locked);
  return <>{say(locked)}{part && <small> {part}</small>}</>;
}

/** A coin's vestings: what they lock together and until when, then each one. */
export function VestingPanel({ rows, now, partial, people = new Map(), coin, vestCoin, wallet, hides: own, observe, error, pending, moreFailed, loading, retry, more }: Readonly<{
  rows: readonly DirectoryRow[]; now: bigint;
  /** More are still to be loaded, so nothing is said of all of them together. */
  partial: boolean;
  people?: Beneficiaries; coin: VestedCoin;
  vestCoin?: { coinType: string; symbol: string };
  wallet: string | null;
  /** Whether an address is the reader's and its amounts are hidden, for the wallets they do not trade with now. */
  hides?: (address: string) => boolean;
  /** Tells which schedules are on screen, so only their people are asked for. */
  observe?: Observe;
  error?: boolean; pending?: boolean;
  moreFailed?: boolean; loading?: boolean; retry?: () => void; more?: () => void;
}>) {
  const hides = useHides(wallet, own);
  if (error && !moreFailed) return <EmptyState title="Vestings unavailable" action={<KitButton onClick={retry}>Retry</KitButton>} />;
  if (pending) return <PendingPanel label="Loading vestings" />;
  if (!rows.length) return <EmptyState title={vestCoin ? `No $${vestCoin.symbol} is locked in a vesting` : "Nothing is locked in a vesting"} action={vestCoin && <VestCoin {...vestCoin} />} />;
  const words = wordsFor(coin), locking = partial ? null : lockingRows(rows, now), nowMs = Number(now);
  // With the others' amounts on the page, a total would give the reader's own away.
  return <>
    {!!locking?.some(hides) && <TabFigures figures={[{ label: "Locked now", value: HIDDEN_AMOUNT }]} />}
    {!!locking?.length && !locking.some(hides) && <Totals rows={locking} nowMs={nowMs} words={words} />}
    <Rows rows={byLocked(rows, now)} people={people} observe={observe} nowMs={nowMs} words={words} wallet={wallet} hides={hides} />
    {partial && <KitButton size="lg" loading={!!loading} loadingLabel="Loading vestings" onClick={more}>
      {moreFailed ? "Retry loading more" : "Load more"}
    </KitButton>}
  </>;
}

const VestCoin = ({ coinType, symbol }: Readonly<{ coinType: string; symbol: string }>) =>
  <KitButtonLink variant="primary" prefetch={false} href={"/vesting/new?coin=" + encodeURIComponent(coinType)}>Vest {symbol}</KitButtonLink>;
