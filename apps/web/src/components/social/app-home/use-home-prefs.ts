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

/**
 * Home's choices as state, written to the Home cookie on every change. Each change applies to the
 * latest prefs, so two in one press both hold (Trending's Reset clears its Filters and its sort), and
 * a press that changes nothing writes nothing. A press writes this screen's whole prefs, so each open
 * screen stays consistent with itself and the cookie holds the last one pressed.
 */
export function useHomePrefs(initialPrefs: AppHomePrefs): readonly [AppHomePrefs, (change: (now: AppHomePrefs) => AppHomePrefs) => void] {
  const [prefs, setPrefs] = useState(() => mounted ? cookiePrefs(initialPrefs) : initialPrefs);
  const latest = useRef(prefs);
  useEffect(() => {
    mounted = true;
  }, []);
  const update = (change: (now: AppHomePrefs) => AppHomePrefs) => {
    const next = change(latest.current);
    // The prefs objects all come from one construction path, so equal prefs serialize identically.
    if (JSON.stringify(next) === JSON.stringify(latest.current)) return;
    latest.current = next;
    setPrefs(next);
    writePrefs(next);
  };
  return [prefs, update];
}
