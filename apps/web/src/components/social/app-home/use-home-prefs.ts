"use client";

import { useEffect, useRef, useState } from "react";

import { APP_HOME_PREFS_COOKIE, appHomePrefsCookieLine, parseAppHomePrefs, rebasePrefs, type AppHomePrefs } from "./app-home-model";

/**
 * Whether Home has mounted in this tab. The first mount hydrates the server's HTML, so it starts from
 * the server's reading. A later mount (Back from a coin) may come from Next's router cache
 * (`staleTimes.dynamic`), whose server prefs are as old as that payload, so it reads the cookie
 * instead: every write lands there at once, from this tab or another.
 */
let mounted = false;

/** The Home cookie's value as `document.cookie` holds it, or null when there is none. */
function cookieValue(): string | null {
  const pair = document.cookie.split("; ").find((part) => part.startsWith(`${APP_HOME_PREFS_COOKIE}=`));
  return pair === undefined ? null : pair.slice(APP_HOME_PREFS_COOKIE.length + 1);
}

function writePrefs(prefs: AppHomePrefs): void {
  try {
    document.cookie = appHomePrefsCookieLine(prefs, window.location.protocol === "https:");
  } catch {
    // A refused cookie: the choice still holds for this visit.
  }
}

/**
 * Home's choices as state, written to the Home cookie on every change. A press writes only what it
 * changed: when the cookie moved since this screen last wrote it (another tab), the press applies to
 * the cookie's prefs, so this screen never writes back a choice it merely showed. Each change applies
 * to the latest prefs, so two in one press both hold (Trending's Reset clears its Filters and its
 * sort), and a press that changes nothing writes nothing.
 */
export function useHomePrefs(initialPrefs: AppHomePrefs): readonly [AppHomePrefs, (change: (now: AppHomePrefs) => AppHomePrefs) => void] {
  const [prefs, setPrefs] = useState(() => mounted ? parseAppHomePrefs(cookieValue() ?? undefined) : initialPrefs);
  const latest = useRef(prefs);
  // The cookie as this screen last left it; unknown until its first write. With cookies refused it
  // stays null, so the press applies to the screen's own prefs and the choice still holds.
  const seen = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    mounted = true;
  }, []);
  const update = (change: (now: AppHomePrefs) => AppHomePrefs) => {
    const before = latest.current;
    const after = change(before);
    if (JSON.stringify(after) === JSON.stringify(before)) return;
    const stored = cookieValue();
    const next = stored === seen.current ? after : rebasePrefs(parseAppHomePrefs(stored ?? undefined), before, after);
    latest.current = next;
    setPrefs(next);
    writePrefs(next);
    seen.current = cookieValue();
  };
  return [prefs, update];
}
