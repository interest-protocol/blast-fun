"use client";

import { useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FilterChoices, FilterRow, FilterRule, FindPerson, PickMenu, RemoveFilter } from "#web/components/blast-ui/blocks/coin/FilterRow.tsx";
import { FilterSheet, SheetChoices, SheetFind } from "#web/components/blast-ui/blocks/coin/FilterSheet.tsx";
import { HistoryMore } from "#web/components/blast-ui/blocks/coin/HistoryMore.tsx";
import { HoldersTools } from "#web/components/blast-ui/blocks/coin/holders-tools.ts";
import { COUNTING_HOLDERS } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { PeopleSkeleton, PeopleTable, type PeopleKind, type PeopleOrder } from "#web/components/blast-ui/blocks/coin/PeopleTable.tsx";
import { SORT_WORDS, type PeopleFacts, type PeopleSort, type PersonRow } from "#web/components/blast-ui/blocks/coin/people.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useFollowingList } from "#web/components/launchpad/activity/following-lists.ts";
import { useInspection } from "#web/components/launchpad/activity/trade-view.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useCommitMinute } from "#web/components/social/commit/commit-clock.ts";
import type { ActivityUnits } from "#web/components/launchpad/activity/ActivityView.tsx";
import type { useIndexedPoolTradeView } from "#web/components/social/coins/IndexedPoolTrades.tsx";
import { POOL_TRADES_LOOKBACK } from "#web/components/social/coins/indexed-pool-live.ts";
import { recentTraders } from "./recent-traders.ts";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { LAUNCH_FACTS, type HolderPnl, type HolderTrend, type PeopleSorting, type TraderPeriod } from "./coin-people.ts";
import { EVERYBODY, orderOf, useHolderRows, useNarrowed, useOwners, useOwnTrader, usePeople, useTraderRows, type Narrowing, type PeopleCoin, type Who } from "./use-coin-people.ts";

const PNL: readonly Readonly<{ value: HolderPnl; label: string }>[] = [{ value: "all", label: "All" }, { value: "profit", label: "In profit" }, { value: "loss", label: "At a loss" }];
const PERIODS: readonly Readonly<{ value: TraderPeriod; label: string }>[] = [{ value: "24h", label: "24h" }, { value: "7d", label: "7d" }, { value: "all", label: "All time" }];
const WHO: Readonly<Record<Exclude<Who, "all">, Readonly<{ label: string; explain: string }>>> = {
  following: { label: "Following", explain: "Only people you follow who share their portfolio" },
  smart: { label: "Smart Money", explain: "Only wallets with the best results on Blast" },
  sniper: { label: "Snipers", explain: "Only wallets that bought in the coin’s first minute" },
  linked: { label: "Likely same owner", explain: "Only wallets that keep sending to each other, so one person may have them all" },
};
const TRENDS: readonly Readonly<{ value: HolderTrend; label: string }>[] = [{ value: "any", label: "Any" }, { value: "buying", label: "Buying more" }, { value: "selling", label: "Selling" }, { value: "holding", label: "Not trading" }];
const DO_NOBODY: Readonly<Record<HolderTrend, string | null>> = { any: null, buying: "Nobody bought more in the last 7 days", selling: "Nobody sold more than they bought in the last 7 days", holding: "Everybody traded in the last 7 days" };
/** Why nobody is left, when the list is narrowed to some. */
function nobody({ who, find }: Narrowing, did: string): string | null {
  if (find) return `Nobody found for “${find}”`;
  return who === "all" ? null : { following: `Nobody you follow ${did} this coin`, smart: `No Smart Money ${did} this coin`, sniper: `No sniper ${did} this coin`, linked: "No wallets with a likely same owner" }[who];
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

const ALL_HOLDERS = { sorting: LARGEST, pnl: "all" as HolderPnl, trend: "any" as HolderTrend, narrowing: EVERYBODY };
const ALL_TRADERS = { sorting: BEST, period: "all" as TraderPeriod, narrowing: EVERYBODY };

/** Whether anybody looks at the list. A search or a choice that finds nobody has no row in view either, and waits for one. */
const looksOn = (visible: ReadonlySet<string> | null, { who, find }: Narrowing) => visible === null || visible.size > 0 || who !== "all" || find !== "";

/** Everybody who holds the coin, largest first until another order is asked for. */
export function CoinHolders({ coin }: Readonly<{ coin: PeopleCoin }>) {
  const [{ sorting, pnl, trend, narrowing }, change] = useKept("holders", coin, ALL_HOLDERS);
  const [visible, observe] = useRowsInView(true);
  const supply = useContext(ChartMarketCapSupply), following = useFollowingList("holders", coin.launchId);
  const everybody = useHolderRows(coin, sorting, { pnl, trend, snipers: narrowing.who === "sniper" }, supply, looksOn(visible, narrowing), narrowing.who === "following");
  const list = useNarrowed("holders", coin, everybody, narrowing, sorting, { filter: { pnl, trend, snipers: narrowing.who === "sniper" } });
  const linked = narrowing.who === "linked" && !narrowing.find;
  const owners = useOwners(list.rows, visible, coin, linked);
  const order = orderOf(sorting, list.sortable, sorting => change({ sorting }));
  const place = useContext(HoldersTools);
  // The likely owners come whole from the coin's map, which knows neither profit nor trades: one choice puts the other out.
  const among = (next: Partial<typeof ALL_HOLDERS>) => change({ ...next, ...(narrowing.who === "linked" && { narrowing: { ...narrowing, who: "all" } }) });
  // Only a launch's holders can be told apart by profit; nothing is offered that would answer nothing.
  const tools = list.whole && <PeopleTools label="Filter holders" order={order} narrowing={narrowing} narrow={narrowing => change({ narrowing, ...(narrowing.who === "linked" && { pnl: "all", trend: "any" }) })} offered={{ following, sniper: true, linked: owners.any }}
    on={pnl !== "all" || trend !== "any"} clear={() => change({ pnl: "all", trend: "any", narrowing: EVERYBODY })}
    sheet={<><SheetChoices label="Profit" options={PNL} value={pnl} onPick={pnl => among({ pnl })} /><SheetChoices label="What they did in the last 7 days" options={TRENDS} value={trend} onPick={trend => among({ trend })} /></>}
    removes={trend !== "any" && <RemoveFilter onRemove={() => change({ trend: "any" })}>{TRENDS.find(({ value }) => value === trend)?.label ?? trend}</RemoveFilter>}>
    <FilterChoices label="Profit or loss" options={PNL} value={pnl} onPick={pnl => among({ pnl })} />
  </PeopleTools>;
  return <>
    {place ? createPortal(tools, place) : tools}
    <PeopleList {...list} {...(linked && { more: undefined })} kind="holders" label="Holders" rows={owners.rows} openGroups={linked} order={order} observe={observe} facts={list.whole ? LAUNCH_FACTS : undefined}
      empty={nobody(narrowing, "holds") ?? DO_NOBODY[trend] ?? HOLDS_NOBODY[pnl]} waiting={list.counting ? COUNTING_HOLDERS + "." : undefined} />
  </>;
}

/** Who made the most of the coin, with the viewer's own place over the list. */
export function CoinTraders({ coin }: Readonly<{ coin: PeopleCoin & Readonly<{ launchId: string }> }>) {
  const [{ sorting, period, narrowing }, change] = useKept("traders", coin, ALL_TRADERS);
  const [visible, observe] = useRowsInView(true);
  const everybody = useTraderRows(coin, sorting, period, looksOn(visible, narrowing), narrowing.who === "following");
  const list = useNarrowed("traders", coin, everybody, narrowing, sorting, { period });
  const following = useFollowingList("traders", coin.launchId);
  const mine = useOwnTrader(coin, sorting, period, list.whole);
  const rows = usePeople(mine ? [mine, ...list.rows] : list.rows, visible);
  const order = orderOf(sorting, list.sortable, sorting => change({ sorting }));
  return <>
    {list.whole && <PeopleTools label="Filter traders" order={order} usual="profit" narrowing={narrowing} narrow={narrowing => change({ narrowing })} offered={{ following }}>
      <FilterChoices label="Period" options={PERIODS} value={period} onPick={period => change({ period })} />
    </PeopleTools>}
    <PeopleList {...list} kind="traders" label="Traders by profit" own={mine && rows[0]} rows={mine ? rows.slice(1) : rows} order={order} observe={observe}
      empty={nobody(narrowing, "traded") ?? (period === "all" ? "No trades yet" : "Nobody traded in this period")} />
  </>;
}

/** Who traded the most in the latest swaps. Profit needs every trade a wallet made, and a coin launched elsewhere has older ones than ours. */
export function RecentTraders({ trades: { rankable, recent, pending, unavailable, retry }, units }: Readonly<{ trades: ReturnType<typeof useIndexedPoolTradeView>; units: ActivityUnits }>) {
  const [visible, observe] = useRowsInView(true);
  const swaps = rankable.slice(0, POOL_TRADES_LOOKBACK);
  const rows = usePeople(recentTraders(swaps, units, recent.quotes), visible);
  const scope = swaps.length === 1 ? "By volume in the last swap" : `By volume in the last ${swaps.length} swaps`;
  return <PeopleList kind="recent" label="Traders by volume" scope={scope} rows={rows} pending={pending} failed={unavailable} retry={() => void retry()} observe={observe} empty={swaps.length ? "No wallet’s swaps are all priced yet" : "No recent swaps"} />;
}

/**
 * What is shown and whom, and on a narrow list, which has no column names to press, its order. A choice with nobody
 * behind it is not offered. A list with more to ask (`sheet`) keeps every choice behind the funnel too.
 */
function PeopleTools({ label, order, usual = "value", narrowing, narrow, offered = {}, on = false, clear, sheet, removes, children }: Readonly<{
  label: string; order: PeopleOrder; usual?: PeopleSort; narrowing: Narrowing; narrow: (next: Narrowing) => void; offered?: Readonly<Partial<Record<Who, boolean>>>;
  /** Something in the sheet is not the usual one. */ on?: boolean; clear?: () => void; sheet?: ReactNode; removes?: ReactNode; children: ReactNode;
}>) {
  const phone = usePhoneLayout();
  const audience = useInspection()?.audience;
  const { who: chosen, find } = narrowing;
  const known: Readonly<Partial<Record<Who, boolean>>> = { smart: !!audience?.smart.size, ...offered };
  const people = (Object.keys(WHO) as (keyof typeof WHO)[]).filter(who => chosen === who || known[who]);
  const options = [...order.can].filter(by => by !== "share").map(by => ({ value: by, label: SORT_WORDS[by] }));
  const look = (find: string) => narrow({ ...narrowing, find });
  return <FilterRow label={label} narrow={phone} tools={<>
    {phone && options.length > 1 && <PickMenu label="Sort by" options={options} value={order.by} on={order.by !== usual} onPick={by => { if (by !== order.by) order.change(by); }} />}
    {!(phone && sheet) && <FindPerson label="Find a wallet" find={find} onFind={look} />}
    {sheet && <FilterSheet title={label} done="Show holders" on={on || chosen !== "all" || find !== ""} onClear={() => clear?.()}>{() => <>
      {phone && <SheetFind label="Wallet" name="Find a wallet" find={find} onFind={look} />}
      {people.length > 0 && <SheetChoices<Who> label="Who" value={chosen} onPick={who => narrow({ ...narrowing, who })} options={[{ value: "all", label: "Everyone" }, ...people.map(who => ({ value: who, label: WHO[who].label }))]} />}
      {sheet}
    </>}</FilterSheet>}
  </>}>
    {children}
    {people.length > 0 && <FilterRule />}
    {people.map(who => <Chip key={who} pressed={chosen === who} title={WHO[who].explain}
      onClick={() => narrow({ ...narrowing, who: chosen === who ? "all" : who })}>{WHO[who].label}</Chip>)}
    {removes}
    {phone && sheet && find && <RemoveFilter onRemove={() => look("")}>{find}</RemoveFilter>}
  </FilterRow>;
}

type ListProps = Readonly<{
  kind: PeopleKind; label: string; scope?: string; rows: readonly PersonRow[]; own?: PersonRow | null; order?: PeopleOrder; facts?: PeopleFacts; empty: string; openGroups?: boolean;
  /** Why there is nobody yet, though there will be. */
  waiting?: string;
  pending: boolean; failed: boolean; /** Why it failed, where asking again is no help. */ reason?: string | null; /** Another order or filter is on its way: the last answer stays until it lands. */ changing?: boolean;
  loadingMore?: boolean; moreFailed?: boolean; more?: () => void; retry: () => void;
  observe: (row: HTMLElement | null) => (() => void) | undefined;
}>;

const UNAVAILABLE: Readonly<Record<PeopleKind, string>> = { holders: "Holders could not load", traders: "Top traders unavailable right now", recent: "Top traders unavailable right now" };

function NoList({ reason, usual, recovery }: Readonly<{ reason: ListProps["reason"]; usual: string; recovery: ReactNode }>) {
  return reason ? <EmptyState role="alert" title={reason} /> : <EmptyState role="alert" title={usual} action={recovery} />;
}

function PeopleList({ kind, label, scope, rows, own, order, facts, openGroups, empty, waiting, pending, failed, reason, changing = false, loadingMore = false, moreFailed = false, more, retry, observe }: ListProps) {
  const now = useCommitMinute();
  if (pending) return <PeopleSkeleton kind={kind} facts={facts} />;
  const recovery = <KitButton variant="text" onClick={retry}>Retry</KitButton>;
  if (failed && !rows.length) return <NoList reason={reason} usual={UNAVAILABLE[kind]} recovery={recovery} />;
  if (waiting) return <EmptyState title={waiting} />;
  // Not found so far, with more of the list to go through.
  if (!rows.length) return <EmptyState title={empty} action={more && <KitButton loading={loadingMore} loadingLabel="Looking" onClick={more}>Look further</KitButton>} />;
  return <>
    <PeopleTable kind={kind} label={label} scope={scope} rows={rows} own={own} order={order} now={now} observe={observe} facts={facts} openGroups={openGroups} stale={changing || (failed && !moreFailed)} />
    {failed && !moreFailed
      ? <p role="status">Delayed. Showing the last update. {recovery}</p>
      : moreFailed ? <HistoryMore load={retry} label="Loading more" retry="More could not load. Retry" />
      : <HistoryMore load={more} loading={loadingMore} label={kind === "holders" ? "Loading more holders" : "Loading more traders"} />}
  </>;
}
