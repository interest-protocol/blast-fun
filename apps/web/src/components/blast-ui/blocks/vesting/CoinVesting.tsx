"use client";

import clsx from "clsx";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { shortQty } from "@blast/core/lib/format.ts";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import { numberDecimal } from "#web/lib/market-format.ts";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { directoryAmounts, duration, lockState, ownSchedule, payable, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { releaseDate } from "#web/lib/vesting/discovery.ts";
import { YEAR, lockedAt, lockingRows, nextRelease } from "#web/lib/vesting/locked-curve.ts";
import { scheduleBounds, unlockDate } from "#web/lib/vesting/schedule-display.ts";
import { EmptyState } from "../../EmptyState.tsx";
import { IntentLink } from "../../NavigationLink.tsx";
import { PendingPanel } from "../../PendingPanel.tsx";
import { KitButton, KitButtonLink } from "../../kit/KitButton.tsx";
import { usePhoneLayout, useShellPrefs } from "../../use-shell-prefs.ts";
import { PersonCell, type Person } from "../coin/PersonCell.tsx";
import { dollars, supplyText } from "../coin/people.ts";
import { TabFigures } from "../coin/TabFigures.tsx";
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

/** The coin's live price and market cap in dollars, null while unknown. */
export type VestedCoin = Readonly<{ symbol: string; priceUsd: string | null; marketCapUsd: string | null }>;

/** Amounts of the coin in words: dollars at the live price, else coins; and as a share of the supply its market cap counts. */
function wordsFor({ symbol, priceUsd, marketCapUsd }: VestedCoin) {
  const price = Number(priceUsd), cap = Number(marketCapUsd);
  return {
    say: (coins: number) => price > 0 ? dollars(numberDecimal(coins * price))! : `${shortQty(coins)} ${symbol}`,
    share: (coins: number) => price > 0 && cap > 0 ? supplyText({ shareBps: coins * price / cap * 1e4 }) : null,
  };
}
type Words = ReturnType<typeof wordsFor>;

const DAY = 86_400_000;
/** "on 12 Jan", or how long until it once that is under a day. */
const onDate = (at: number, nowMs: number) => at - nowMs < DAY ? duration(BigInt(at - nowMs), false) : "on " + releaseDate(BigInt(at), BigInt(nowMs));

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
      ...(next ? [{ label: next.at === null ? "Released each day" : "Next release", value: <>{say(next.amount)}{next.at !== null && <small> {onDate(next.at, nowMs)}</small>}</> }] : []),
      { label: "Next 12 months", value: say(locked - lockedAt(rows, nowMs + YEAR)) },
    ]} />
    <LockedCurve rows={rows} nowMs={nowMs} say={say} share={share} ticks={ticks} />
  </>;
}

/** Who a schedule pays, as every tab of the coin's table names them. */
export type Beneficiaries = ReadonlyMap<string, Omit<Person, "wallet">>;

type Shared = Readonly<{ nowMs: number; words: Words; wallet: string | null; /** The reader hides their amounts. */ amountsHidden: boolean }>;

const NONE = "—";

/** The day a schedule's last coins come free. */
function endsOn(row: DirectoryRow): string {
  const end = scheduleBounds(row.terms)?.[1];
  return end === undefined ? NONE : unlockDate(end).day;
}

/** The row's figures in words. Amounts of the reader's own stay hidden while they hide theirs. */
export function figuresOf(row: DirectoryRow, { nowMs, words: { say, share }, wallet, amountsHidden }: Shared) {
  const amounts = directoryAmounts(row, BigInt(nowMs)), one = [row], total = BigInt(row.total);
  const always = { released: amounts && total ? Number(amounts.vested * 100n / total) + "%" : NONE, ends: endsOn(row) };
  const hide = amountsHidden && ownSchedule(row, wallet);
  if (!amounts) return { ...always, locked: NONE, share: NONE, next: null };
  const locked = lockedAt(one, nowMs), next = row.coin_decimals !== null && amounts.unvested > 0n ? nextRelease(one, nowMs) : null;
  const when = next && (next.at === null ? "a day" : onDate(next.at, nowMs));
  if (hide) return { ...always, locked: HIDDEN_AMOUNT, share: NONE, next: when ? { amount: HIDDEN_AMOUNT, when } : null };
  if (row.coin_decimals === null) return { ...always, locked: compactVestingAmount(amounts.unvested, null), share: NONE, next: null };
  return { ...always, locked: say(locked), share: (locked > 0 && share(locked)) || NONE, next: next && when ? { amount: say(next.amount), when } : null };
}

function Row({ row, rank, person, ...shared }: Shared & Readonly<{ row: DirectoryRow; rank: number; person: Omit<Person, "wallet"> | undefined }>) {
  const { nowMs, wallet } = shared;
  const { locked, share, released, next, ends } = figuresOf(row, shared);
  const href = vestingPath(row.schedule_id), claim = payable(row, wallet, BigInt(nowMs));
  const over = row.status !== "active" || row.total === row.released;
  return <li className={clsx(table.row, styles.row)} data-stat={row.schedule_id} data-over={over || undefined}>
    <span className={table.rank}>{rank}</span>
    <span className={clsx(table.who, styles.who)}>
      <PersonCell profile={null} {...person} wallet={row.beneficiary} name={row.beneficiary === wallet ? "You" : person?.name} />
      {/* Most can't be taken back. One that can, or that ended, says so. */}
      {lockState(row) !== "Irrevocable" && <RiskBadge row={row} />}
    </span>
    <span className={clsx(table.value, table.end)}><span className="sr-only">Locked </span><b>{locked}</b></span>
    <span className={clsx(styles.share, table.end)}><span className="sr-only">Of supply </span>{share}</span>
    <span className={clsx(styles.released, table.end)}><span className="sr-only">Released </span>{released}</span>
    <span className={clsx(styles.next, table.end)}>{claim ? <KitButtonLink className={styles.claim} href={href} size="sm">Claim</KitButtonLink>
      : <><span className="sr-only">Next release </span>{next ? <>{next.amount} <span className={table.at}>{next.when}</span></> : NONE}</>}</span>
    <span className={clsx(styles.ends, table.end)}><span className="sr-only">Ends </span>{ends}</span>
    <span className={table.line} aria-hidden="true">{released} released{next && !claim && ` · next ${next.amount} ${next.when}`}</span>
    <IntentLink className={styles.open} href={href} aria-label="Open this vesting" />
  </li>;
}

const HEADS = [["who", "Belongs to"], ["value", "Locked"], ["share", "Supply"], ["released", "Released"], ["next", "Next release"], ["ends", "Ends"]] as const;

function Rows({ rows, people, ...shared }: Omit<Shared, "amountsHidden"> & Readonly<{ rows: readonly DirectoryRow[]; people: Beneficiaries }>) {
  const { amountsHidden } = useShellPrefs();
  return <div className={clsx(table.people, styles.table)}>
    <div className={clsx(table.head, styles.row, styles.head)} aria-hidden="true">
      <span className={table.rank}>#</span>
      {HEADS.map(([key, label]) => <span key={key} className={key === "who" ? table.who : clsx(styles[key as keyof typeof styles], table.end)}>{label}</span>)}
    </div>
    <ol className={table.list} aria-label="Vestings">{rows.map((row, i) => <Row key={row.schedule_id} row={row} rank={i + 1} person={people.get(row.beneficiary)} {...shared} amountsHidden={amountsHidden} />)}</ol>
  </div>;
}

/** Largest still locked first; those that lock nothing any more come last. */
function byLocked(rows: readonly DirectoryRow[], now: bigint): readonly DirectoryRow[] {
  const locked = new Map(rows.map(row => [row, directoryAmounts(row, now)?.unvested ?? 0n]));
  return [...rows].sort((a, b) => locked.get(b)! > locked.get(a)! ? 1 : locked.get(b)! < locked.get(a)! ? -1 : 0);
}

/** A coin's vestings: what they lock together and until when, then each one. */
export function VestingPanel({ rows, now, partial, people = new Map(), coin, vestCoin, wallet, error, pending, moreFailed, loading, retry, more }: Readonly<{
  rows: readonly DirectoryRow[]; now: bigint;
  /** More are still to be loaded, so nothing is said of all of them together. */
  partial: boolean;
  people?: Beneficiaries; coin: VestedCoin;
  vestCoin?: { coinType: string; symbol: string };
  wallet: string | null; error?: boolean; pending?: boolean;
  moreFailed?: boolean; loading?: boolean; retry?: () => void; more?: () => void;
}>) {
  if (error && !moreFailed) return <EmptyState title="Vestings unavailable" action={<KitButton onClick={retry}>Retry</KitButton>} />;
  if (pending) return <PendingPanel label="Loading vestings" />;
  if (!rows.length) return <EmptyState title={vestCoin ? `No $${vestCoin.symbol} is locked in a vesting` : "Nothing is locked in a vesting"} action={vestCoin && <VestCoin {...vestCoin} />} />;
  const words = wordsFor(coin), locking = partial ? null : lockingRows(rows, now), nowMs = Number(now);
  return <>
    {!!locking?.length && <Totals rows={locking} nowMs={nowMs} words={words} />}
    <Rows rows={byLocked(rows, now)} people={people} nowMs={nowMs} words={words} wallet={wallet} />
    {partial && <KitButton size="lg" loading={!!loading} loadingLabel="Loading vestings" onClick={more}>
      {moreFailed ? "Retry loading more" : "Load more"}
    </KitButton>}
  </>;
}

const VestCoin = ({ coinType, symbol }: Readonly<{ coinType: string; symbol: string }>) =>
  <KitButtonLink variant="primary" prefetch={false} href={"/vesting/new?coin=" + encodeURIComponent(coinType)}>Vest {symbol}</KitButtonLink>;
