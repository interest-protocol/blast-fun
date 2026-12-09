"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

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
 * Only a quick-buy press decides the stored quick buy. When another tab has saved a newer quick buy,
 * a navigation press (tab, lane, view, window, filters) and a tab coming back into view or focus take
 * it whole from the cookie, so an older open tab never overwrites it and the screen spends what it
 * shows. A cookie that did not change since this tab last looked is not adopted: a dropped write
 * (blocked or expired cookie) keeps this visit's choice instead of falling back to the defaults.
 */
export function useHomePrefs(initialPrefs: AppHomePrefs): readonly [AppHomePrefs, (change: (now: AppHomePrefs) => AppHomePrefs) => void] {
  const [prefs, setPrefs] = useState(() => mounted ? cookiePrefs(initialPrefs) : initialPrefs);
  const latest = useRef(prefs);
  /** The stored quick buy as this tab last saw it. */
  const seen = useRef<string | null>(null);
  const storedQuickKey = (now: AppHomePrefs) => JSON.stringify(quickOf(cookiePrefs(now)));
  /** `now` with the stored quick buy, when another tab changed it since this tab last looked. */
  const withStoredQuick = (now: AppHomePrefs): AppHomePrefs => {
    const stored = cookiePrefs(now);
    const key = JSON.stringify(quickOf(stored));
    if (key === seen.current) return now;
    seen.current = key;
    return { ...now, ...quickOf(stored) };
  };
  /** Show the stored quick buy when another tab changed it since this tab last looked. */
  const adopt = (now: AppHomePrefs) => {
    const next = withStoredQuick(now);
    if (sameQuick(next, now)) return;
    latest.current = next;
    setPrefs(next);
  };
  const adoptStoredQuickBuy = useEffectEvent(() => adopt(latest.current));
  useEffect(() => {
    mounted = true;
    // `seen` starts empty, so a stored quick buy that differs from the server's is adopted after hydration.
    adoptStoredQuickBuy();
    document.addEventListener("visibilitychange", adoptStoredQuickBuy);
    window.addEventListener("focus", adoptStoredQuickBuy);
    return () => {
      document.removeEventListener("visibilitychange", adoptStoredQuickBuy);
      window.removeEventListener("focus", adoptStoredQuickBuy);
    };
  }, []);
  const update = (change: (now: AppHomePrefs) => AppHomePrefs) => {
    const changed = change(latest.current);
    const next = sameQuick(changed, latest.current) ? withStoredQuick(changed) : changed;
    // The prefs objects all come from one construction path, so equal prefs serialize identically.
    if (JSON.stringify(next) === JSON.stringify(latest.current)) return;
    latest.current = next;
    setPrefs(next);
    const before = seen.current;
    writePrefs(next);
    // A refused or dropped write leaves the stored quick buy as it was: keep the baseline.
    if (storedQuickKey(next) === before) return;
    seen.current = JSON.stringify(quickOf(next));
    // Another tab wrote between this write and the read: take its quick buy whole.
    adopt(next);
  };
  return [prefs, update];
}
