"use client";

/* Client wrapper for the desktop Home list-row examples: it holds the tab, view, search, filters and tab order. */
import { useState } from "react";

import styles from "./example-home.module.css";
import { keysInOrder } from "./hotkeys.ts";
import {
  DesktopFilterPopover,
  DesktopSearch,
  DesktopSortPopover,
  HOME_RANGES,
  TRENDING_SORTS,
  trendingRanges,
  type DesktopRangeValues,
} from "./DesktopSearch.tsx";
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
  const [ranges, setRanges] = useState<DesktopRangeValues>(start.ranges ?? {});
  const [verifiedOnly, setVerifiedOnly] = useState(start.verifiedOnly ?? false);
  const [sort, setSort] = useState<Sort>(start.sort ?? "trending");
  const [filtersOpen, setFiltersOpen] = useState(start.filtersOpen ?? false);
  const [orderOpen, setOrderOpen] = useState(start.orderOpen ?? false);
  const [order, setOrder] = useState<readonly DesktopHomeTab[]>(start.order ?? DESKTOP_TAB_ORDER);
  // A frame that opens on a changed order opens with the keys that order would have: dealt by
  // place, not carried by the tab.
  const [keys, setKeys] = useState(() => keysInOrder(DESKTOP_TAB_ORDER, start.order ?? DESKTOP_TAB_ORDER, DESKTOP_TAB_KEYS));
  const [query, setQuery] = useState(start.query ?? "");
  const [searchOpen, setSearchOpen] = useState(false);
  const trending = tab === "trending";
  const changed = order.some((id, n) => id !== DESKTOP_TAB_ORDER[n]) || order.some((id) => keys[id] !== DESKTOP_TAB_KEYS[id]);
  return (
    <div className={styles.row}>
      <DesktopTabs keys={keys} tab={tab} tabs={order} unread={start.unread} view={tab === "launches" || trending ? view : null} viewKey="G"
        onTab={setTab} onView={setView}
        search={<DesktopSearch hotkey="/" onOpenChange={setSearchOpen} onQueryChange={setQuery} open={searchOpen} query={query} />}
        filters={tab === "posts" ? null : (
          <DesktopFilterPopover onOpenChange={setFiltersOpen} open={filtersOpen} ranges={trending ? trendingRanges("1h") : HOME_RANGES} values={ranges}
            sort={trending ? { options: TRENDING_SORTS, value: sort, onChange: setSort } : undefined}
            verifiedOnly={trending ? undefined : verifiedOnly} onVerifiedOnlyChange={setVerifiedOnly}
            onRangeChange={(id, end, text) => setRanges((now) => ({ ...now, [id]: { ...now[id], [end]: text } }))}
            onReset={() => {
              setRanges({});
              setVerifiedOnly(false);
              if (trending) setSort("trending");
            }} />
        )}
        order={{
          changed,
          open: orderOpen,
          onOpenChange: setOrderOpen,
          onMove: (id, to) => setOrder((now) => {
            const next = now.filter((other) => other !== id);
            next.splice(to, 0, id);
            // The screen deals the keys by place on a move; the frame has to show the same thing.
            setKeys((held) => keysInOrder(now, next, held));
            return next;
          }),
          onKeyChange: (id, key) => {
            if (!/^[A-Z0-9]$/.test(key)) return `${key} is taken. Pick another key`;
            const holder = order.find((other) => other !== id && keys[other] === key);
            setKeys((now) => ({ ...now, [id]: key, ...(holder ? { [holder]: now[id] } : {}) }));
            return null;
          },
          onReset: () => {
            setOrder(DESKTOP_TAB_ORDER);
            setKeys(DESKTOP_TAB_KEYS);
          },
        }} />
    </div>
  );
}

/** Trending's sort on a button of its own, open. */
export function SortExample() {
  const [sort, setSort] = useState<Sort>("volume");
  const [open, setOpen] = useState(true);
  return (
    <div className={styles.end}>
      <DesktopSortPopover onChange={setSort} onOpenChange={setOpen} open={open} options={TRENDING_SORTS} value={sort} />
    </div>
  );
}
