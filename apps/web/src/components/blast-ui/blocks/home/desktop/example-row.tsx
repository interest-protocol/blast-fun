"use client";

/* Client wrapper for the desktop Home list-row examples: it holds the tab, view, search, filters and tab order. */
import { HomeDisplay } from "../../../controls.ts";
import { useState, type ReactNode } from "react";

import { LaunchFiltersExample } from "../LaunchFilterControls.example.client.tsx";
import styles from "./example-home.module.css";
import { keysInOrder } from "./hotkeys.ts";
import { DesktopFilterPopover, DesktopSearch, DesktopSortPopover, type DesktopRangeValues } from "./DesktopSearch.tsx";
import { trendingRanges } from "../money-range.ts";
import { TRENDING_SORTS, type TrendingSortKey } from "../trending-orders.ts";
import { LaneFiltersPopover, type DesktopLaneFilter } from "./DesktopLane.tsx";
import { DESKTOP_TAB_KEYS, DESKTOP_TAB_ORDER } from "./desktop-tabs.ts";
import {
  DesktopTabs,
  type DesktopHomeTab,
  type DesktopView,
} from "./DesktopTabs.tsx";

type Sort = TrendingSortKey;

export type TabsRowStart = Readonly<{
  tab?: DesktopHomeTab;
  view?: DesktopView;
  unread?: Partial<Record<DesktopHomeTab, boolean>>;
  ranges?: DesktopRangeValues;
  sort?: Sort;
  filtersOpen?: boolean;
  held?: boolean;
  orderOpen?: boolean;
  order?: readonly DesktopHomeTab[];
  query?: string;
}>;

/** The list row as the board draws it at 1100 px, every control live. */
export function TabsRowExample(start: TabsRowStart) {
  const [tab, setTab] = useState<DesktopHomeTab>(start.tab ?? "launches");
  const [view, setView] = useState<DesktopView>(start.view ?? "list");
  // The key stays with its position, so order and keys change as one state.
  const [{ order, keys }, setArrangement] = useState(() => {
    const order = start.order ?? DESKTOP_TAB_ORDER;
    return { order, keys: keysInOrder(DESKTOP_TAB_ORDER, order, DESKTOP_TAB_KEYS) };
  });
  const [open, setOpen] = useState(start.orderOpen ?? false);
  const [focus, setFocus] = useState(false);
  const [top, setTop] = useState(false);
  const [side, setSide] = useState(true);
  const [query, setQuery] = useState(start.query ?? "");
  const [searchOpen, setSearchOpen] = useState(false);
  const filters = useTabsRowFilters(start, tab, view);
  const trending = tab === "trending";
  const changed = order.some((id, n) => id !== DESKTOP_TAB_ORDER[n]);
  return (
    <HomeDisplay value={{ open, setOpen, top, setTop, side, setSide, focus, setFocus }}>
    <div className={styles.row}>
      <DesktopTabs keys={keys} tab={tab} tabs={order} unread={start.unread} view={tab === "launches" || trending ? view : null} viewKey="G"
        launchFilters={tab === "launches" && <LaunchFiltersExample held={start.held} />}
        onTab={setTab} onView={setView}
        search={<DesktopSearch hotkey="/" onOpenChange={setSearchOpen} onQueryChange={setQuery} open={searchOpen} query={query} />}
        filters={filters}
        order={{
          changed,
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
    </HomeDisplay>
  );
}

/**
 * The tabs row's Filters slot, as the screen fills it: Launches as a grid gets the chosen lane's
 * own filters; Trending gets its own; elsewhere null, and the slot keeps its room.
 * A hook, so the filters keep their state while another tab empties the slot.
 */
function useTabsRowFilters(start: TabsRowStart, tab: DesktopHomeTab, view: DesktopView): ReactNode {
  const [ranges, setRanges] = useState<DesktopRangeValues>(start.ranges ?? {});
  const [sort, setSort] = useState<Sort>(start.sort ?? "trending");
  const [filtersOpen, setFiltersOpen] = useState(start.filtersOpen ?? false);
  const [laneFilter, setLaneFilter] = useState<DesktopLaneFilter>({});
  if (tab === "posts" || (tab === "launches" && view === "list")) return null;
  if (tab === "launches") {
    return <LaneFiltersPopover filter={laneFilter} lane="new" onFilterChange={setLaneFilter} onOpenChange={setFiltersOpen} open={filtersOpen} place="tabs" />;
  }
  const reset = () => {
    setRanges({});
    setSort("trending");
  };
  return <DesktopFilterPopover onOpenChange={setFiltersOpen} open={filtersOpen} ranges={trendingRanges("1h")} values={ranges}
    sort={{ options: TRENDING_SORTS, value: sort, onChange: setSort }}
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
