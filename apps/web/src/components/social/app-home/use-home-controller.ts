"use client";

import { useReducer } from "react";

import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";

import { APP_HOME_TABS, withPay, withQuick, type AppHomePrefs, type AppHomeTab, type AppHomeView, type FilterTab, type LaneChoice, type QuickBuy, type QuickPay, type TabFilter, type TrendingWindow } from "./app-home-model";

/** Home's tabs, in the board's order, on both boards. */
export const HOME_TABS = APP_HOME_TABS;
export type HomeTab = AppHomeTab;

/** One-tap quick buys in flight (by coin key), and how many landed per coin this visit. */
export type QuickBuyState = Readonly<{ busy: ReadonlySet<string>; bought: ReadonlyMap<string, number> }>;
export type QuickBuyEvent = Readonly<{ type: "start" | "success" | "failure"; key: string }>;
export const NO_QUICK_BUYS: QuickBuyState = { busy: new Set(), bought: new Map() };

/**
 * One coin's quick buy: `start` marks it busy (a second tap while busy changes nothing), and the
 * wallet's answer frees it; a landed buy counts once.
 */
export function quickBuyReducer(state: QuickBuyState, { type, key }: QuickBuyEvent): QuickBuyState {
  if (type === "start") {
    if (state.busy.has(key)) return state;
    return { ...state, busy: new Set(state.busy).add(key) };
  }
  if (!state.busy.has(key)) return state;
  const busy = new Set(state.busy);
  busy.delete(key);
  if (type === "failure") return { ...state, busy };
  return { busy, bought: new Map(state.bought).set(key, (state.bought.get(key) ?? 0) + 1) };
}

/** What a ⚡ tap does: sign in first, nothing while that coin's buy is in flight, else buy. */
export function quickBuyStep(input: Readonly<{ signedIn: boolean; busy: boolean }>): "signIn" | "wait" | "buy" {
  if (!input.signedIn) return "signIn";
  return input.busy ? "wait" : "buy";
}

/**
 * Home's choices, shared by the phone and desktop trees: the tab, the lane, the view, each lane's
 * Filters sheet choices, each tab's Filters, Trending's sort and timeframe and the ⚡ amount per pay
 * coin, plus the quick buys in flight. Every choice goes through `update` (state and the Home cookie),
 * so the next visit opens where this one was left. Each change applies to the latest prefs, so two in
 * one press (Trending's Reset clears its Filters and its sort) both hold.
 */
export function useHomeController(prefs: AppHomePrefs, update: (change: (prefs: AppHomePrefs) => AppHomePrefs) => void) {
  const [buys, dispatch] = useReducer(quickBuyReducer, NO_QUICK_BUYS);
  const quick: QuickBuy = { amount: prefs.amount, pay: prefs.pay, slippageBps: prefs.slippageBps, amounts: prefs.amounts };
  return {
    tab: prefs.tab,
    openTab: (tab: HomeTab) => update((now) => ({ ...now, tab })),
    lane: prefs.lane,
    pickLane: (lane: AppHomeColumn) => update((now) => ({ ...now, lane })),
    view: prefs.view,
    setView: (view: AppHomeView) => update((now) => ({ ...now, view })),
    /** Each lane's Filters sheet choices (one object while unchanged, so lists derived from it can memo on it). */
    choices: prefs.phone,
    choice: (column: AppHomeColumn) => prefs.phone[column],
    setChoice: (column: AppHomeColumn, choice: LaneChoice) => update((now) => ({ ...now, phone: { ...now.phone, [column]: choice } })),
    sort: prefs.sort,
    setSort: (sort: string) => update((now) => ({ ...now, sort })),
    trendingWindow: prefs.trendingWindow,
    setTrendingWindow: (trendingWindow: TrendingWindow) => update((now) => ({ ...now, trendingWindow })),
    tabFilters: prefs.tabFilters,
    setTabFilter: (tab: FilterTab, filter: TabFilter) => update((now) => ({ ...now, tabFilters: { ...now.tabFilters, [tab]: filter } })),
    quick,
    /** Sets the ⚡ amount, pay coin and slippage; the amount is also kept as that coin's own. */
    setQuick: (next: QuickBuy) => update((now) => withQuick(now, next)),
    /** Switches the pay coin and brings back that coin's own amount. */
    setPay: (pay: QuickPay) => update((now) => withPay(now, pay)),
    buys,
    buy: dispatch,
  };
}

export type HomeController = ReturnType<typeof useHomeController>;
