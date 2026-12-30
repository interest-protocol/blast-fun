"use client";

import { useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FilterChoices, FilterRow, FilterRule, FindPerson, PickMenu } from "#web/components/blast-ui/blocks/coin/FilterRow.tsx";
import { HistoryMore } from "#web/components/blast-ui/blocks/coin/HistoryMore.tsx";
import { HoldersTools } from "#web/components/blast-ui/blocks/coin/holders-tools.ts";
import { COUNTING_HOLDERS } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { PeopleSkeleton, PeopleTable, SORT_WORDS, type PeopleKind, type PeopleOrder } from "#web/components/blast-ui/blocks/coin/PeopleTable.tsx";
import type { PeopleFacts, PeopleSort, PersonRow } from "#web/components/blast-ui/blocks/coin/people.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useInspection } from "#web/components/launchpad/activity/trade-view.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useCommitMinute } from "#web/components/social/commit/commit-clock.ts";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { LAUNCH_FACTS, type HolderPnl, type PeopleSorting, type TraderPeriod } from "./coin-people.ts";
import { EVERYBODY, orderOf, useHolderRows, useNarrowed, useOwnTrader, usePeople, useTraderRows, type Narrowing, type PeopleCoin, type Who } from "./use-coin-people.ts";

const PNL: readonly Readonly<{ value: HolderPnl; label: string }>[] = [{ value: "all", label: "All" }, { value: "profit", label: "In profit" }, { value: "loss", label: "At a loss" }];
const PERIODS: readonly Readonly<{ value: TraderPeriod; label: string }>[] = [{ value: "24h", label: "24h" }, { value: "7d", label: "7d" }, { value: "30d", label: "30d" }, { value: "all", label: "All time" }];
const WHO: Readonly<Record<Exclude<Who, "all">, Readonly<{ label: string; explain: string }>>> = {
  following: { label: "Following", explain: "Only people you follow who share their portfolio" },
  smart: { label: "Smart Money", explain: "Only wallets with the best results on Blast" },
};
/** Why nobody is left, when the list is narrowed to some. */
function nobody({ who, find }: Narrowing, did: string): string | null {
  if (find) return `Nobody found for “${find}”`;
  return who === "following" ? `Nobody you follow ${did} this coin` : who === "smart" ? `No Smart Money ${did} this coin` : null;
}
const HOLDS_NOBODY: Readonly<Record<HolderPnl, string>> = { all: "No holders yet", profit: "Nobody is in profit", loss: "Nobody is at a loss" };
const LARGEST: PeopleSorting = { by: "value", order: "desc" };
const BEST: PeopleSorting = { by: "profit", order: "desc" };

/** A list as it was left, for a visit that comes back to it. */
function useKept<View>(list: string, coin: PeopleCoin, usual: View) {
  const [view, setView] = useState(usual);
  useListContent("coin-people:" + list + ":" + coin.coinType, view, setView, { restoreOnMount: true });
  return [view, (next: Partial<View>) => setView(held => ({ ...held, ...next }))] as const;
}

const ALL_HOLDERS = { sorting: LARGEST, pnl: "all" as HolderPnl, narrowing: EVERYBODY };
const ALL_TRADERS = { sorting: BEST, period: "all" as TraderPeriod, narrowing: EVERYBODY };

/** Everybody who holds the coin, largest first until another order is asked for. */
export function CoinHolders({ coin }: Readonly<{ coin: PeopleCoin }>) {
  const [{ sorting, pnl, narrowing }, change] = useKept("holders", coin, ALL_HOLDERS);
  const [visible, observe] = useRowsInView(true);
  const supply = useContext(ChartMarketCapSupply);
  const everybody = useHolderRows(coin, sorting, pnl, supply, visible === null || visible.size > 0, narrowing.who === "following");
  const list = useNarrowed("holders", coin, everybody, narrowing, sorting);
  const rows = usePeople(list.rows, visible);
  const order = orderOf(sorting, list.sortable, sorting => change({ sorting }));
  const place = useContext(HoldersTools);
  // Only a launch's holders can be told apart by profit; nothing is offered that would answer nothing.
  const tools = list.whole && <PeopleTools label="Filter holders" order={order} narrowing={narrowing} narrow={narrowing => change({ narrowing })}>
    <FilterChoices label="Profit or loss" options={PNL} value={pnl} onPick={pnl => change({ pnl })} />
  </PeopleTools>;
  return <>
    {place ? createPortal(tools, place) : tools}
    <PeopleList {...list} kind="holders" label="Holders" rows={rows} order={order} observe={observe} facts={list.whole ? LAUNCH_FACTS : undefined}
      empty={nobody(narrowing, "holds") ?? HOLDS_NOBODY[pnl]} waiting={list.counting ? COUNTING_HOLDERS + "." : undefined} />
  </>;
}

/** Who made the most of the coin, with the viewer's own place over the list. */
export function CoinTraders({ coin }: Readonly<{ coin: PeopleCoin & Readonly<{ launchId: string }> }>) {
  const [{ sorting, period, narrowing }, change] = useKept("traders", coin, ALL_TRADERS);
  const [visible, observe] = useRowsInView(true);
  const everybody = useTraderRows(coin, sorting, period, visible === null || visible.size > 0, narrowing.who === "following");
  const list = useNarrowed("traders", coin, everybody, narrowing, sorting, period);
  const mine = useOwnTrader(coin, sorting, period, list.whole);
  const rows = usePeople(mine ? [mine, ...list.rows] : list.rows, visible);
  const order = orderOf(sorting, list.sortable, sorting => change({ sorting }));
  return <>
    {list.whole && <PeopleTools label="Filter traders" order={order} usual="profit" narrowing={narrowing} narrow={narrowing => change({ narrowing })}>
      <FilterChoices label="Period" options={PERIODS} value={period} onPick={period => change({ period })} />
    </PeopleTools>}
    <PeopleList {...list} kind="traders" label="Traders by profit" own={mine && rows[0]} rows={mine ? rows.slice(1) : rows} order={order} observe={observe}
      empty={nobody(narrowing, "traded") ?? (period === "all" ? "No trades yet" : "Nobody traded in this period")} />
  </>;
}

/** What is shown and whom, and on a narrow list, which has no column names to press, its order. A choice with nobody behind it is not offered. */
function PeopleTools({ label, order, usual = "value", narrowing, narrow, children }: Readonly<{
  label: string; order: PeopleOrder; usual?: PeopleSort; narrowing: Narrowing; narrow: (next: Narrowing) => void; children: ReactNode;
}>) {
  const phone = usePhoneLayout();
  const audience = useInspection()?.audience;
  const offered = (["following", "smart"] as const).filter(who => narrowing.who === who || !!audience?.[who].size);
  const options = [...order.can].filter(by => by !== "share").map(by => ({ value: by, label: SORT_WORDS[by] }));
  return <FilterRow label={label} narrow={phone} tools={<>{phone && options.length > 1 && <PickMenu label="Sort by" options={options} value={order.by} on={order.by !== usual} onPick={by => { if (by !== order.by) order.change(by); }} />}
    <FindPerson label="Find a wallet" find={narrowing.find} onFind={find => narrow({ ...narrowing, find })} /></>}>
    {children}
    {offered.length > 0 && <FilterRule />}
    {offered.map(who => <Chip key={who} pressed={narrowing.who === who} title={WHO[who].explain}
      onClick={() => narrow({ ...narrowing, who: narrowing.who === who ? "all" : who })}>{WHO[who].label}</Chip>)}
  </FilterRow>;
}

type ListProps = Readonly<{
  kind: PeopleKind; label: string; rows: readonly PersonRow[]; own?: PersonRow | null; order: PeopleOrder; facts?: PeopleFacts; empty: string;
  /** Why there is nobody yet, though there will be. */
  waiting?: string;
  pending: boolean; failed: boolean; /** Another order or filter is on its way: the last answer stays until it lands. */ changing: boolean;
  loadingMore: boolean; moreFailed: boolean; more?: () => void; retry: () => void;
  observe: (row: HTMLElement | null) => (() => void) | undefined;
}>;

const NAMES: Readonly<Record<PeopleKind, string>> = { holders: "Holders", traders: "Top traders" };

function PeopleList({ kind, label, rows, own, order, facts, empty, waiting, pending, failed, changing, loadingMore, moreFailed, more, retry, observe }: ListProps) {
  const now = useCommitMinute();
  if (pending) return <PeopleSkeleton kind={kind} facts={facts} />;
  const recovery = <KitButton variant="text" onClick={retry}>Retry</KitButton>;
  if (failed && !rows.length) return <EmptyState role="alert" title={NAMES[kind] + " could not load"} action={recovery} />;
  if (waiting) return <EmptyState title={waiting} />;
  if (!rows.length) return <EmptyState title={empty} />;
  return <>
    <PeopleTable kind={kind} label={label} rows={rows} own={own} order={order} now={now} observe={observe} facts={facts} stale={changing || (failed && !moreFailed)} />
    {failed
      ? <p role="status">{moreFailed ? "More could not load." : "Delayed. Showing the last update."} {recovery}</p>
      : <HistoryMore load={more} loading={loadingMore} label={kind === "holders" ? "Loading more holders" : "Loading more traders"} />}
  </>;
}
