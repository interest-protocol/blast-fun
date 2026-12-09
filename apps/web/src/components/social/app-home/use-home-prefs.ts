"use client";

import { useEffect, useRef, useState } from "react";

import { APP_HOME_PREFS_COOKIE, appHomePrefsCookieLine, parseAppHomePrefs, type AppHomePrefs } from "./app-home-model";

/**
 * Whether Home has mounted in this tab. The first mount hydrates the server's HTML, so it starts from
 * the server's reading. A later mount (Back from a coin) may come from Next's router cache
 * (`staleTimes.dynamic`), whose server prefs are as old as that payload, so it reads the cookie
 * instead: every write lands there at once.
 */
let mounted = false;

/** The Home cookie's prefs; `fallback` when the cookie cannot be read. */
function cookiePrefs(fallback: AppHomePrefs): AppHomePrefs {
  try {
    const pair = document.cookie.split("; ").find((part) => part.startsWith(`${APP_HOME_PREFS_COOKIE}=`));
    return parseAppHomePrefs(pair?.slice(APP_HOME_PREFS_COOKIE.length + 1));
  } catch {
    return fallback;
  }
}

function writePrefs(prefs: AppHomePrefs): void {
  try {
    document.cookie = appHomePrefsCookieLine(prefs, window.location.protocol === "https:");
  } catch {
    // A refused cookie: the choice still holds for this visit.
  }
}

/** The quick buy: one choice (`amounts[pay]` is `amount`), so it is only ever taken whole. */
function quickOf(prefs: AppHomePrefs) {
  return { amount: prefs.amount, pay: prefs.pay, amounts: prefs.amounts, slippageBps: prefs.slippageBps };
}

function sameQuick(a: AppHomePrefs, b: AppHomePrefs): boolean {
  return JSON.stringify(quickOf(a)) === JSON.stringify(quickOf(b));
}

/**
 * Home's choices as state, written to the Home cookie on every change. Each change applies to the
 * latest prefs, so two in one press both hold (Trending's Reset clears its Filters and its sort), and
 * a press that changes nothing writes nothing.
 *
 * Only a quick-buy press decides the stored quick buy. A navigation press (tab, lane, view, window,
 * filters) takes the quick buy whole from the cookie, so an older open tab never overwrites a newer
 * amount, coin or slippage saved by another tab; the screen adopts it too, so it spends what it
 * shows. A tab coming back into view adopts the stored quick buy the same way.
 */
export function useHomePrefs(initialPrefs: AppHomePrefs): readonly [AppHomePrefs, (change: (now: AppHomePrefs) => AppHomePrefs) => void] {
  const [prefs, setPrefs] = useState(() => mounted ? cookiePrefs(initialPrefs) : initialPrefs);
  const latest = useRef(prefs);
  useEffect(() => {
    mounted = true;
    const adoptStoredQuickBuy = () => {
      if (document.visibilityState !== "visible") return;
      const now = latest.current;
      const next = { ...now, ...quickOf(cookiePrefs(now)) };
      if (sameQuick(next, now)) return;
      latest.current = next;
      setPrefs(next);
    };
    document.addEventListener("visibilitychange", adoptStoredQuickBuy);
    return () => document.removeEventListener("visibilitychange", adoptStoredQuickBuy);
  }, []);
  const update = (change: (now: AppHomePrefs) => AppHomePrefs) => {
    const changed = change(latest.current);
    const next = sameQuick(changed, latest.current) ? { ...changed, ...quickOf(cookiePrefs(changed)) } : changed;
    // The prefs objects all come from one construction path, so equal prefs serialize identically.
    if (JSON.stringify(next) === JSON.stringify(latest.current)) return;
    latest.current = next;
    setPrefs(next);
    writePrefs(next);
  };
  return [prefs, update];
}
