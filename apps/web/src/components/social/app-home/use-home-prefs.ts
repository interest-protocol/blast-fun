"use client";

import { useRef, useState } from "react";

import { appHomePrefsCookieLine, type AppHomePrefs } from "./app-home-model";

/**
 * The choices this page last wrote. A soft navigation back to Home (Back from a coin) can remount it
 * from Next's router cache (`staleTimes.dynamic`), whose server prefs are as old as that payload;
 * these are newer. Empty on a hard load, so hydration always starts from the server's reading.
 */
let written: AppHomePrefs | null = null;

function writePrefs(prefs: AppHomePrefs): void {
  written = prefs;
  try {
    document.cookie = appHomePrefsCookieLine(prefs, window.location.protocol === "https:");
  } catch {
    // A refused cookie: the choice still holds for this visit.
  }
}

/**
 * Home's choices as state, written to the Home cookie on every change. Each change applies to the
 * latest prefs, so two in one press both hold (Trending's Reset clears its Filters and its sort), and
 * a press that changes nothing writes nothing.
 */
export function useHomePrefs(initialPrefs: AppHomePrefs): readonly [AppHomePrefs, (change: (now: AppHomePrefs) => AppHomePrefs) => void] {
  const [prefs, setPrefs] = useState(() => written ?? initialPrefs);
  const latest = useRef(prefs);
  const update = (change: (now: AppHomePrefs) => AppHomePrefs) => {
    const next = change(latest.current);
    if (JSON.stringify(next) === JSON.stringify(latest.current)) return;
    latest.current = next;
    setPrefs(next);
    writePrefs(next);
  };
  return [prefs, update];
}
