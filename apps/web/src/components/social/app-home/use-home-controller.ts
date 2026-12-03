"use client";

import { useReducer, useState } from "react";

import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";

import type { AppHomePrefs, AppHomeView, LaneChoice, QuickBuy } from "./app-home-model";

/** Home's phone tabs, in the board's order. Launches and Following are also the desktop's. */
export const HOME_TABS = ["launches", "trending", "following", "posts"] as const;
export type HomeTab = (typeof HOME_TABS)[number];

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
 * Home's choices, shared by the phone and desktop trees: the tab, the lane (stored only once the
 * visitor picks one), the view, each lane's Filters sheet choices, Trending's sort and the ⚡ amount,
 * plus the quick buys in flight. Saved choices go through `save` (state and the Home cookie).
 */
export function useHomeController(prefs: AppHomePrefs, save: (prefs: AppHomePrefs) => void) {
  const [tab, setTab] = useState<HomeTab>(prefs.tab);
  const [buys, dispatch] = useReducer(quickBuyReducer, NO_QUICK_BUYS);
  const quick: QuickBuy = { amount: prefs.amount, pay: prefs.pay, slippageBps: prefs.slippageBps };
  return {
    tab,
    /** Opens a tab; Launches and Following are remembered for the next visit. */
    openTab(next: HomeTab) {
      setTab(next);
      if ((next === "launches" || next === "following") && next !== prefs.tab) save({ ...prefs, tab: next });
    },
    lane: prefs.lane,
    pickLane(next: AppHomeColumn) {
      if (next !== prefs.lane || !prefs.laneChosen) save({ ...prefs, lane: next, laneChosen: true });
    },
    view: prefs.view,
    setView: (view: AppHomeView) => save({ ...prefs, view }),
    /** Each lane's Filters sheet choices (one object while unchanged, so lists derived from it can memo on it). */
    choices: prefs.phone,
    choice: (column: AppHomeColumn) => prefs.phone[column],
    setChoice: (column: AppHomeColumn, choice: LaneChoice) => save({ ...prefs, phone: { ...prefs.phone, [column]: choice } }),
    sort: prefs.sort,
    setSort: (sort: string) => save({ ...prefs, sort }),
    quick,
    setQuick: (next: QuickBuy) => save({ ...prefs, ...next }),
    buys,
    buy: dispatch,
  };
}

export type HomeController = ReturnType<typeof useHomeController>;
