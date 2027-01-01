"use client";

import type { ReactNode } from "react";
import { vestingPath, type PublicVesting, type VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
import { coinDisplayAlias } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { HIDDEN_AMOUNT, NO_VALUE, shortAddress } from "@blast/core/web/format.ts";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { VestingFrame } from "#web/components/blast-ui/blocks/profile/tool-frames.tsx";
import { VESTING_COLUMNS, VESTING_LABELS, VESTING_NAMES, VESTING_TABS, type VestingTab } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, MissingRows, NoMatches, RowTime } from "#web/components/blast-ui/DataList.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { MoreRows } from "#web/components/blast-ui/MoreRows.tsx";
import { PageTabs } from "#web/components/blast-ui/PageTabs.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { readAgain } from "#web/components/blast-ui/reads-on.ts";
import { useListSearch } from "#web/components/blast-ui/use-list-search.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { useWalletSchedules } from "#web/components/social/portfolio/ReceivedSchedules.tsx";
import { scheduleRows } from "#web/components/social/portfolio/received-schedules.ts";
import { SignInLink, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { compactVestingAmount, exactAmount } from "#web/lib/vesting/amount-display.ts";
import { directoryAmounts, lockState, payable, timing, upcoming } from "#web/lib/vesting/directory.ts";
import { historyDecimals, historyEntry, historySymbol } from "#web/lib/vesting/history-copy.ts";
import { useUnlocksShown } from "./unlocks-shown.ts";
import { useReleaseClock } from "./use-directory.ts";
import { useVestingHistory } from "./use-vesting-history.ts";
import { useHistoryNames, useVestingNames } from "./use-vesting-names.ts";

/** Coins on a schedule, short; every digit on hover. */
function Coins({ atoms, coin, hidden }: Readonly<{
  atoms: bigint | string; coin: Readonly<{ symbol: string; decimals: number | null }>; hidden: boolean;
}>) {
  if (hidden) return <>{HIDDEN_AMOUNT}</>;
  return <span title={exactAmount(atoms, coin.decimals) + " " + coin.symbol}>{compactVestingAmount(atoms, coin.decimals)}</span>;
}

const scheduleSymbol = (row: PublicVesting) => coinDisplayAlias(row.coin_type)?.symbol ?? row.coin_symbol ?? "Coin";
const scheduleCoin = (row: PublicVesting) => ({ type: row.coin_type, symbol: scheduleSymbol(row), icon: row.coin_icon_url, decimals: row.coin_decimals });

/** The next coins this schedule releases, or where it stands. */
function nextRelease(row: PublicVesting, now: bigint, hidden: boolean) {
  const next = upcoming(row, now);
  const when = timing(row, now, next);
  return next && !hidden && when !== "Streaming" ? `+${compactVestingAmount(next.amount, row.coin_decimals)} ${when}` : when;
}

type RowProps<T> = Readonly<{ row: T; wallet: string; hidden: boolean }>;

export function ReceivingRow({ row, now, wallet, hidden }: RowProps<PublicVesting> & Readonly<{ now: bigint }>) {
  const coin = scheduleCoin(row);
  const due = directoryAmounts(row, now)?.releasable;
  return <CoinRow
    action={payable(row, wallet, now) ? <KitButtonLink aria-label={`Claim ${coin.symbol} from schedule ${shortAddress(row.schedule_id)}`} href={vestingPath(row.schedule_id)} size="xs">Claim</KitButtonLink> : null}
    coin={coin}
    href={vestingPath(row.schedule_id)}
    note={<Coins atoms={row.total} coin={coin} hidden={hidden} />}
    sub={nextRelease(row, now, hidden)}
    tag={{ text: lockState(row), tone: null }}
    tone={due ? "claim" : null}
    value={due === undefined ? NO_VALUE : <Coins atoms={due} coin={coin} hidden={hidden} />}
  />;
}

/** What has not been released yet; a schedule that ended holds nothing back. */
function stillLocked(row: PublicVesting, now: bigint) {
  return row.status === "active" ? directoryAmounts(row, now)?.unvested : 0n;
}

export function CreatedRow({ row, now, wallet, hidden, name }: RowProps<PublicVesting> & Readonly<{ now: bigint; name?: string }>) {
  const coin = scheduleCoin(row);
  const locked = stillLocked(row, now);
  return <CoinRow
    coin={coin}
    href={vestingPath(row.schedule_id)}
    note={<Coins atoms={row.total} coin={coin} hidden={hidden} />}
    sub={<span title={row.beneficiary}>to {row.beneficiary === wallet ? "You" : name ?? shortAddress(row.beneficiary, 4, 3)}</span>}
    tag={{ text: lockState(row), tone: null }}
    value={locked === undefined ? NO_VALUE : <Coins atoms={locked} coin={coin} hidden={hidden} />}
  />;
}

const PERSON = { Beneficiary: "to", From: "from", "Refund to": "refund to" } as const;

/** Whom the event concerns, unless it is only you: an event of yours needs no name. */
function eventPerson({ word, person }: ReturnType<typeof historyEntry>, wallet: string, name?: string) {
  const you = person.address === wallet;
  if (you && word !== "Created") return null;
  return <span title={person.address}>{PERSON[person.label]} {you ? "You" : name ?? shortAddress(person.address, 4, 3)}</span>;
}

export function EventRow({ row: event, wallet, hidden, nowMs, name }: RowProps<VestingHistoryEvent> & Readonly<{ nowMs: number; name?: string }>) {
  const entry = historyEntry(event, wallet);
  const coin = { type: event.coin_type, symbol: historySymbol(event), icon: event.coin_icon_url, decimals: historyDecimals(event) };
  const transaction = useExplorerUrl("tx", event.digest);
  const person = eventPerson(entry, wallet, name);
  return <CoinRow
    action={transaction ? <TransactionLink href={transaction} label={`View ${coin.symbol} ${entry.word.toLowerCase()} transaction`} /> : null}
    coin={coin}
    href={vestingPath(event.schedule_id)}
    note={entry.paid ? <Coins atoms={entry.paid.atoms} coin={coin} hidden={hidden} /> : null}
    sub={<><RowTime at={Number(event.timestamp_ms)} now={nowMs} />{person ? <> · {person}</> : null}</>}
    tag={{ text: entry.word, tone: entry.word === "Claimed" ? "claim" : null }}
    value={<Coins atoms={entry.figure.atoms} coin={coin} hidden={hidden} />}
  />;
}

function History({ wallet, hidden }: Readonly<{ wallet: string; hidden: boolean }>) {
  const history = useVestingHistory(wallet);
  const events = history.data?.pages.flatMap(page => page.events) ?? [];
  const { name, observe } = useHistoryNames(events, wallet);
  const now = useChartClock(30_000, true);
  const { field, matches, searching, clear } = useListSearch("vesting:history:" + wallet, VESTING_LABELS.history);
  const pending = history.isPending || now === null;
  let empty = <EmptyState role="status" title="No vesting history yet" />;
  if (searching && events.length) empty = <NoMatches what="events" onClear={clear} />;
  // Also when an earlier read found none; a page that failed at the end has its own retry there.
  else if (history.isError) empty = <ActivityError title="Vesting history could not load" retry={history.hasNextPage ? undefined : () => readAgain(history)} />;
  const stale = history.isError && !history.isFetchNextPageError && events.length > 0;
  return <DataList action columns={VESTING_COLUMNS.history} empty={empty} label={VESTING_LABELS.history} pending={pending} search={field(!pending)}
    items={events.filter(event => matches(historySymbol(event), event.coin_type))} itemKey={event => event.event_id}
    row={event => <div data-stat={event.event_id} ref={observe}>
      <EventRow hidden={hidden} name={name(event, historyEntry(event, wallet).person.address)} nowMs={now ?? 0} row={event} wallet={wallet} />
    </div>}
    end={stale || history.hasNextPage ? <>
      {stale ? <MissingRows text="New events could not load." retry={() => readAgain(history)} /> : null}
      {history.hasNextPage ? <MoreRows query={history} /> : null}
    </> : undefined}
    virtual />;
}

/** What can be claimed now comes first. */
function dueFirst(rows: readonly PublicVesting[], wallet: string, now: bigint) {
  const due = new Set(rows.filter(row => payable(row, wallet, now)));
  return [...due, ...rows.filter(row => !due.has(row))];
}

const NONE = { receiving: "No vestings yet", created: "No vestings created yet" } as const;

function Schedules({ wallet, hidden, tab }: Readonly<{ wallet: string; hidden: boolean; tab: Exclude<VestingTab, "history"> }>) {
  const read = useWalletSchedules(wallet);
  const receiving = tab === "receiving";
  const all = read.data ? scheduleRows(read.data, tab) : [];
  const now = useReleaseClock(all, read.dataUpdatedAt, "list");
  const { name, observe } = useVestingNames(receiving ? [] : all);
  const { field, matches, searching, clear } = useListSearch("vesting:" + tab + ":" + wallet, VESTING_LABELS[tab]);
  const pending = !read.data && !read.isError;
  let empty = <EmptyState role="status" title={NONE[tab]} />;
  if (read.isError) empty = <ActivityError title="Vestings could not load" retry={() => readAgain(read)} />;
  else if (searching && all.length) empty = <NoMatches what="vestings" onClear={clear} />;
  const shown = read.isError ? [] : all.filter(row => matches(scheduleSymbol(row), row.coin_type));
  useUnlocksShown(pending ? null : receiving ? shown.filter(row => payable(row, wallet, now)).map(row => row.schedule_id) : []);
  return <DataList action={receiving} columns={VESTING_COLUMNS[tab]} empty={empty} label={VESTING_LABELS[tab]} pending={pending} search={field(!pending)}
    items={receiving ? dueFirst(shown, wallet, now) : shown} itemKey={row => row.schedule_id}
    row={row => receiving ? <ReceivingRow hidden={hidden} now={now} row={row} wallet={wallet} />
      : <div data-stat={row.schedule_id} ref={observe}><CreatedRow hidden={hidden} name={name(row, row.beneficiary)} now={now} row={row} wallet={wallet} /></div>}
    end={read.data?.schedules.length === 200 ? <span>Latest 200 vestings</span> : undefined}
    virtual={shown.length > 60} />;
}

/** The active wallet's vestings, in the profile and on the vesting page: what pays it, what it made, and what happened. */
export function MyVestings({ tab, onTab }: Readonly<{ tab: VestingTab; onTab: (tab: VestingTab) => void }>) {
  const viewer = useSocialViewer();
  const identity = useActiveWallet();
  const hidden = useShellPrefs().amountsHidden;
  const wallet = identity.wallet?.address;
  const blocked = (empty: ReactNode) => <VestingFrame empty={empty} tab={tab} />;
  if (viewer.sessionPending) return <VestingFrame tab={tab} />;
  if (!viewer.signedIn) return blocked(<EmptyState title="Sign in to see your vestings" action={<SignInLink />} />);
  if (identity.isError) return blocked(<ActivityError title="Wallet could not load" retry={() => readAgain(identity)} />);
  if (identity.isPending) return <VestingFrame tab={tab} />;
  if (!wallet) return blocked(<EmptyState title="Connect a wallet to see your vestings" />);
  return <PageTabs group="vesting" label="My vestings" names={VESTING_NAMES} onTab={onTab} tab={tab} tabs={VESTING_TABS}>
    {tab === "history" ? <History hidden={hidden} key={wallet} wallet={wallet} /> : <Schedules hidden={hidden} key={wallet + tab} tab={tab} wallet={wallet} />}
  </PageTabs>;
}
