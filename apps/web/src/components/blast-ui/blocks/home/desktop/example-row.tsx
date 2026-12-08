"use client";

/* Client wrapper for the desktop Home list-row examples: it holds the tab, view, search, filters and tab order. */
import { useState, type ReactNode } from "react";

import styles from "./example-home.module.css";
import { keysInOrder } from "./hotkeys.ts";
import { DesktopFilterPopover, DesktopSearch, DesktopSortPopover, type DesktopRangeValues } from "./DesktopSearch.tsx";
import { TRENDING_SORTS, trendingRanges } from "./home-filter-options.ts";
import { LaneFiltersPopover, type DesktopLaneFilter } from "./DesktopLane.tsx";
import {
  DESKTOP_TAB_KEYS,
  DESKTOP_TAB_ORDER,
  DesktopTabs,
  type DesktopHomeTab,
  type DesktopView,
} from "./DesktopTabs.tsx";

type Sort = (typeof TRENDING_SORTS)[number]["value"];

export type TabsRowStart = Readonly<{
  tab?: DesktopHomeTab;
  view?: DesktopView;
  unread?: Partial<Record<DesktopHomeTab, boolean>>;
  ranges?: DesktopRangeValues;
  verifiedOnly?: boolean;
  sort?: Sort;
  filtersOpen?: boolean;
  orderOpen?: boolean;
  order?: readonly DesktopHomeTab[];
  query?: string;
}>;

/** The list row as the board draws it at 1100 px, every control live. */
export function TabsRowExample(start: TabsRowStart) {
  const [tab, setTab] = useState<DesktopHomeTab>(start.tab ?? "launches");
  const [view, setView] = useState<DesktopView>(start.view ?? "list");
  const [orderOpen, setOrderOpen] = useState(start.orderOpen ?? false);
  // The key stays with its position, so order and keys change as one state.
  const [{ order, keys }, setArrangement] = useState(() => {
    const order = start.order ?? DESKTOP_TAB_ORDER;
    return { order, keys: keysInOrder(DESKTOP_TAB_ORDER, order, DESKTOP_TAB_KEYS) };
  });
  const [query, setQuery] = useState(start.query ?? "");
  const [searchOpen, setSearchOpen] = useState(false);
  const filters = useTabsRowFilters(start, tab, view);
  const trending = tab === "trending";
  const changed = order.some((id, n) => id !== DESKTOP_TAB_ORDER[n]);
  return (
    <div className={styles.row}>
      <DesktopTabs keys={keys} tab={tab} tabs={order} unread={start.unread} view={tab === "launches" || trending ? view : null} viewKey="G"
        onTab={setTab} onView={setView}
        search={<DesktopSearch hotkey="/" onOpenChange={setSearchOpen} onQueryChange={setQuery} open={searchOpen} query={query} />}
        filters={filters}
        order={{
          changed,
          open: orderOpen,
          onOpenChange: setOrderOpen,
          onMove: (id, to) => setArrangement((now) => {
            const next = now.order.filter((other) => other !== id);
            next.splice(to, 0, id);
            // The screen deals the keys by place on a move; the frame has to show the same thing.
            return { order: next, keys: keysInOrder(now.order, next, now.keys) };
          }),
          onReset: () => setArrangement((now) => ({
            order: DESKTOP_TAB_ORDER,
            keys: keysInOrder(now.order, DESKTOP_TAB_ORDER, now.keys),
          })),
        }} />
    </div>
  );
}

/**
 * The tabs row's Filters slot, as the screen fills it: Launches as a grid gets the chosen lane's
 * own filters; Trending and Following get theirs; elsewhere null, and the slot keeps its room.
 * A hook, so the filters keep their state while another tab empties the slot.
 */
function useTabsRowFilters(start: TabsRowStart, tab: DesktopHomeTab, view: DesktopView): ReactNode {
  const [ranges, setRanges] = useState<DesktopRangeValues>(start.ranges ?? {});
  const [verifiedOnly, setVerifiedOnly] = useState(start.verifiedOnly ?? false);
  const [sort, setSort] = useState<Sort>(start.sort ?? "trending");
  const [filtersOpen, setFiltersOpen] = useState(start.filtersOpen ?? false);
  const [laneFilter, setLaneFilter] = useState<DesktopLaneFilter>({});
  if (tab === "posts" || (tab === "launches" && view === "list")) return null;
  if (tab === "launches") {
    return <LaneFiltersPopover filter={laneFilter} lane="new" onFilterChange={setLaneFilter} onOpenChange={setFiltersOpen} open={filtersOpen} place="tabs" title="New" />;
  }
  const trending = tab === "trending";
  const reset = () => {
    setRanges({});
    setVerifiedOnly(false);
    if (trending) setSort("trending");
  };
  return <DesktopFilterPopover onOpenChange={setFiltersOpen} open={filtersOpen} ranges={trending ? trendingRanges("1h") : []} values={ranges}
    sort={trending ? { options: TRENDING_SORTS, value: sort, onChange: setSort } : undefined}
    verifiedOnly={trending ? undefined : verifiedOnly} onVerifiedOnlyChange={setVerifiedOnly}
    onRangeChange={(id, end, text) => setRanges((now) => ({ ...now, [id]: { ...now[id], [end]: text } }))}
    onReset={reset} />;
}

/** Trending's sort on a button of its own, open. */
export function SortExample() {
  const [sort, setSort] = useState<Sort>("marketCap");
  const [open, setOpen] = useState(true);
  return (
    <div className={styles.end}>
      <DesktopSortPopover onChange={setSort} onOpenChange={setOpen} open={open} options={TRENDING_SORTS} value={sort} />
    </div>
  );
}
