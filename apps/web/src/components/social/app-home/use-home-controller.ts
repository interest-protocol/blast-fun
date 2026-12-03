"use client";

import { useReducer, useState } from "react";

import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";

import { withPay, withQuick, type AppHomePrefs, type AppHomeView, type LaneChoice, type QuickBuy, type QuickPay } from "./app-home-model";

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
 * Home's choices, shared by the phone and desktop trees: the tab, the lane (this visit's only: Home
 * opens on New, as both boards), the view, each lane's Filters sheet choices, Trending's sort and the
 * ⚡ amount per pay coin, plus the quick buys in flight. Saved choices go through `save` (state and
 * the Home cookie).
 */
export function useHomeController(prefs: AppHomePrefs, save: (prefs: AppHomePrefs) => void) {
  const [tab, setTab] = useState<HomeTab>(prefs.tab);
  const [lane, setLane] = useState<AppHomeColumn>("new");
  const [buys, dispatch] = useReducer(quickBuyReducer, NO_QUICK_BUYS);
  const quick: QuickBuy = { amount: prefs.amount, pay: prefs.pay, slippageBps: prefs.slippageBps, amounts: prefs.amounts };
  return {
    tab,
    /** Opens a tab; Launches and Following are remembered for the next visit. */
    openTab(next: HomeTab) {
      setTab(next);
      if ((next === "launches" || next === "following") && next !== prefs.tab) save({ ...prefs, tab: next });
    },
    lane,
    pickLane: setLane,
    view: prefs.view,
    setView: (view: AppHomeView) => save({ ...prefs, view }),
    /** Each lane's Filters sheet choices (one object while unchanged, so lists derived from it can memo on it). */
    choices: prefs.phone,
    choice: (column: AppHomeColumn) => prefs.phone[column],
    setChoice: (column: AppHomeColumn, choice: LaneChoice) => save({ ...prefs, phone: { ...prefs.phone, [column]: choice } }),
    sort: prefs.sort,
    setSort: (sort: string) => save({ ...prefs, sort }),
    quick,
    /** Sets the ⚡ amount, pay coin and slippage; the amount is also kept as that coin's own. */
    setQuick: (next: QuickBuy) => save(withQuick(prefs, next)),
    /** Switches the pay coin and brings back that coin's own amount. */
    setPay: (pay: QuickPay) => save(withPay(prefs, pay)),
    buys,
    buy: dispatch,
  };
}

export type HomeController = ReturnType<typeof useHomeController>;
