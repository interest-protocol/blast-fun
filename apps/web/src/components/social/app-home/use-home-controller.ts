"use client";

import { useMemo, useState, useSyncExternalStore } from "react";

import { APP_HOME_COLUMNS, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { OwnColumns } from "#web/components/blast-ui/blocks/home/desktop/table-columns.ts";
import { addColumn, hideParts, pickColumn, removeColumn, savedColumns, startParts, type ColumnLayout, type ColumnPart, type HiddenParts, type LaunchColumn, type RowList } from "#web/components/blast-ui/blocks/home/launch-columns.ts";

import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { withPresetPay, withPresetQuick } from "#web/components/blast-ui/preset-prefs.ts";

import { replaceUrl } from "#web/lib/replace-url.ts";
import { launchFilterUrl, layoutPref, NO_TAB_FILTERS, partsPref, withLaunchSwitches } from "./app-home-model";
import type { LiveBy, AppHomePrefs, AppHomeTab, AppHomeView, FilterTab, LaneChoice, QuickBuy, QuickPay, TabFilter, ThesisOrder, TrendingWindow } from "./app-home-model";

/** How many one-tap quick buys of each coin (by its key) are in flight, and how many landed this visit. */
export type QuickBuyState = Readonly<{ busy: ReadonlyMap<string, number>; bought: ReadonlyMap<string, number> }>;
/** `counts` with that many of `key`, which is gone at none. */
function withCount(counts: ReadonlyMap<string, number>, key: string, count: number): ReadonlyMap<string, number> {
  const next = new Map(counts);
  if (count > 0) next.set(key, count);
  else next.delete(key);
  return next;
}

export type QuickBuyEvent = Readonly<{ type: "start" | "submitted" | "success" | "failure"; key: string }>;
export const NO_QUICK_BUYS: QuickBuyState = { busy: new Map(), bought: new Map() };

/**
 * One coin's quick buys: each `start` keeps it busy until the wallet answered every one; a landed buy counts once.
 */
export function quickBuyReducer(state: QuickBuyState, { type, key }: QuickBuyEvent): QuickBuyState {
  const going = state.busy.get(key) ?? 0;
  if (type === "start") return { ...state, busy: withCount(state.busy, key, going + 1) };
  if (going === 0) return state;
  const busy = withCount(state.busy, key, going - 1);
  if (type !== "success") return { ...state, busy };
  return { busy, bought: new Map(state.bought).set(key, (state.bought.get(key) ?? 0) + 1) };
}

/** One store per mounted board or shell drawer. Each row watches only its own coin. */
export function createQuickBuys() {
  let state = NO_QUICK_BUYS;
  const listeners = new Set<() => void>();
  return {
    read: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    buy(event: QuickBuyEvent) {
      const next = quickBuyReducer(state, event);
      if (next === state) return;
      state = next;
      for (const listener of listeners) listener();
    },
  };
}

export type QuickBuys = ReturnType<typeof createQuickBuys>;

export function useQuickBuys(): QuickBuys {
  return useState(createQuickBuys)[0];
}

const emptyBuys = () => NO_QUICK_BUYS;

/** Only an open portfolio or a visible table needs all the pending coins. */
export function useQuickBuyState(store: QuickBuys, active = true) {
  return useSyncExternalStore(store.subscribe, active ? store.read : emptyBuys, emptyBuys);
}

export function useCoinBuy(store: QuickBuys, key: string) {
  const busy = useSyncExternalStore(store.subscribe, () => store.read().busy.has(key), () => false);
  const bought = useSyncExternalStore(store.subscribe, () => store.read().bought.get(key) ?? 0, () => 0);
  return { busy, bought };
}

export type QuickBuyPress = "signIn" | "wait" | "short" | "join" | "walletPending" | "reconnect" | "signInAgain" | "buy";

/**
 * What a ⚡ tap does. Signed out it signs in, except while the session restores (`walletPending`
 * with no viewer yet): that may be a trader, so a presale join opens its sheet and a buy that signs
 * waits. Nothing while that coin's buy is in flight; a short pill says so, unless another wallet coin
 * may pay (`routes`); a join opens its sheet.
 * A buy that signs waits for the verified signing wallet; with none, the first tap reconnects (reads
 * the account and signer again), and once a reconnect shows the account does not list the signer,
 * the trader signs in again. A failed read never asks for that: each tap reads again instead.
 */
export function quickBuyPress(input: Readonly<{
  signedIn: boolean;
  busy: boolean;
  enough: boolean;
  /** Short of the Quick Buy coin, but the buy may pay from another wallet coin: it goes through every gate below. */
  routes?: boolean;
  join: boolean;
  walletPending: boolean;
  wallet: boolean;
  reconnected: boolean;
}>): QuickBuyPress {
  if (!input.signedIn && !input.walletPending) return "signIn";
  if (input.signedIn && input.busy) return "wait";
  if (!input.enough && !input.routes) return "short";
  if (input.join) return "join";
  if (input.walletPending) return "walletPending";
  if (!input.wallet) return input.reconnected ? "signInAgain" : "reconnect";
  return "buy";
}

/** What a ⚡ spends on every page: the trader's preset, and whether it may say what the wallet holds. */
export function useQuickPreset(): QuickBuy {
  const [preset] = usePresetPrefs();
  const { amountsHidden } = useShellPrefs();
  return useMemo(() => ({ ...preset, balancesHidden: amountsHidden }), [preset, amountsHidden]);
}

const ROW: ColumnLayout = "row";
const UNTOUCHED: HiddenParts = {};

/** The tabs share the page's one scroll, so a tab opens at its top and not where the last one was left. */
const toPageTop = () => window.scrollTo({ top: 0, behavior: "instant" });

/**
 * Home's choices, shared by the phone and desktop trees: the tab, the lane, the view, each lane's
 * Filters sheet choices, each tab's Filters, Trending's sort, timeframe and Following chip and the ⚡ amount per pay
 * coin, plus the quick buys in flight. Every choice goes through `update` (state and the Home cookie),
 * so the next visit opens where this one was left. Each change applies to the latest prefs, so two in
 * one press (Trending's Reset clears its Filters and its sort) both hold.
 */
export function useHomeController(prefs: AppHomePrefs, update: (change: (prefs: AppHomePrefs) => AppHomePrefs) => void) {
  const quickBuys = useQuickBuys();
  // The ⚡ preset is the shell's, so the header carries the same figures on every page.
  const [, setPreset] = usePresetPrefs();
  const quick = useQuickPreset();
  const arrange = (change: (columns: readonly LaunchColumn[]) => readonly LaunchColumn[]) =>
    update((now) => ({ ...now, columns: savedColumns(change(now.columns ?? APP_HOME_COLUMNS)) ?? undefined }));
  return {
    tab: prefs.tab,
    openTab: (tab: AppHomeTab) => {
      update((now) => ({ ...now, tab }));
      toPageTop();
    },
    /** The whole Top 10: Trending over the day, in its own order and with every coin. */
    openTopTen: () => {
      update((now) => ({ ...now, tab: "trending", trendingWindow: "24h", sort: "trending", headerSort: null, following: false, positions: false, tabFilters: NO_TAB_FILTERS }));
      toPageTop();
    },
    lane: prefs.lane,
    pickLane: (lane: AppHomeColumn) => update((now) => ({ ...now, lane })),
    /** The desktop's Launches columns, and whether the reader changed them. */
    columns: prefs.columns ?? APP_HOME_COLUMNS,
    ownColumns: prefs.columns !== undefined,
    /** Puts another list in the column at `at`. */
    pickColumn: (at: number, pick: LaunchColumn) => arrange((columns) => pickColumn(columns, at, pick)),
    addColumn: (column: LaunchColumn) => arrange((columns) => addColumn(columns, column)),
    removeColumn: (column: LaunchColumn) => arrange((columns) => removeColumn(columns, column)),
    resetColumns: () => update((now) => ({ ...now, columns: undefined })),
    /** How four columns or more are laid out. */
    layout: prefs.layout ?? ROW,
    setLayout: (layout: ColumnLayout) => update((now) => ({ ...now, layout: undefined, ...layoutPref(layout) })),
    /** What a list's rows leave out, in the density on screen. A phone and a computer each remember their own, and so do Focus and Standard. */
    leftOut: (list: RowList, phone: boolean): readonly ColumnPart[] => prefs[partsPref(phone, prefs.focus)]?.[list] ?? startParts(Boolean(prefs.focus)),
    hideParts: (lists: readonly RowList[], parts: readonly ColumnPart[], phone: boolean) => update((now) => {
      const key = partsPref(phone, now.focus);
      const hidden = hideParts(now[key] ?? UNTOUCHED, lists, parts, startParts(Boolean(now.focus)));
      return { ...now, [key]: Object.keys(hidden).length ? hidden : undefined };
    }),
    view: prefs.view,
    setView: (view: AppHomeView) => update((now) => ({ ...now, view })),
    /** Each lane's Filters sheet choices (one object while unchanged, so lists derived from it can memo on it). */
    choices: prefs.phone,
    choice: (column: AppHomeColumn) => prefs.phone[column],
    setChoice: (column: AppHomeColumn, choice: LaneChoice) => update((now) => ({ ...now, phone: { ...now.phone, [column]: choice } })),
    sort: prefs.sort,
    /** Picks one of Trending's lists or a sort chip; it also clears a List header's own sort, so the List shows the chip's order. */
    setSort: (sort: string) => update((now) => ({ ...now, sort, headerSort: null })),
    headerSort: prefs.headerSort,
    /** A List header press: its list or chip (Movers, Most holders, Market cap) or its own sort, never both. */
    setHeaderSort: (press: Readonly<{ sort?: string; headerSort: string | null }>) => update((now) => ({ ...now, ...press })),
    /** Whose trades the Live column lists; null until the reader picked. */
    live: prefs.live ?? null,
    setLive: (live: LiveBy) => update((now) => ({ ...now, live })),
    table: prefs.table ?? null,
    setTable: (press: Readonly<{ table: OwnColumns | null; headerSort: string | null }>) => update((now) => ({ ...now, table: press.table ?? undefined, headerSort: press.headerSort })),
    trendingWindow: prefs.trendingWindow,
    setTrendingWindow: (trendingWindow: TrendingWindow) => update((now) => ({ ...now, trendingWindow })),
    tabFilters: prefs.tabFilters,
    setTabFilter: (tab: FilterTab, filter: TabFilter) => update((now) => ({ ...now, tabFilters: { ...now.tabFilters, [tab]: filter } })),
    /** Launches' Positions and Following switches. The URL shows them too, so a copied link opens the same board. */
    held: prefs.held === true,
    followed: prefs.followed === true,
    setLaunchFilters: (held: boolean, followed: boolean) => {
      update((now) => withLaunchSwitches(now, held, followed));
      replaceUrl(launchFilterUrl(window.location.href, held, followed));
    },
    /** Trending's own filters, each on its own: the coins you hold, and the ones you follow or people you follow bought. */
    following: prefs.following,
    positions: prefs.positions === true,
    setPersonal: (next: Readonly<{ following?: boolean; positions?: boolean }>) => update((now) => ({ ...now, ...next })),
    /** The Theses tab's order. */
    theses: prefs.theses ?? "top",
    setTheses: (theses: ThesisOrder) => update((now) => ({ ...now, theses })),
    thesesOnly: prefs.thesesOnly === true,
    toggleThesesOnly: () => update((now) => ({ ...now, thesesOnly: now.thesesOnly ? undefined : true })),
    quick,
    /** Sets the ⚡ amount, pay coin and slippage; the amount is also kept as that coin's own. */
    setQuick: (next: QuickBuy) => setPreset((now) => withPresetQuick(now, next)),
    /** Switches the pay coin and brings back that coin's own amount. */
    setPay: (pay: QuickPay) => setPreset((now) => withPresetPay(now, pay)),
    quickBuys,
  };
}

export type HomeController = ReturnType<typeof useHomeController>;
