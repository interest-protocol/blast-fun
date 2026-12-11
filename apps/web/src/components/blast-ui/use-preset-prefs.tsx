"use client";

import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import {
  parsePresetPrefs,
  presetPrefsCookieLine,
  PRESET_DEFAULT_PREFS,
  PRESET_PREFS_COOKIE,
  type PresetPrefs,
} from "./preset-prefs.ts";

/** The preset cookie's prefs; `fallback` when the cookie cannot be read. */
function cookiePrefs(fallback: PresetPrefs): PresetPrefs {
  try {
    const pair = document.cookie.split("; ").find((part) => part.startsWith(`${PRESET_PREFS_COOKIE}=`));
    return parsePresetPrefs(pair?.slice(PRESET_PREFS_COOKIE.length + 1));
  } catch {
    return fallback;
  }
}

function writePrefs(prefs: PresetPrefs): void {
  try {
    document.cookie = presetPrefsCookieLine(prefs, window.location.protocol === "https:");
  } catch {
    // A refused cookie: the choice still holds for this visit.
  }
}

const keyOf = (prefs: PresetPrefs) => JSON.stringify(prefs);

export type PresetStore = readonly [PresetPrefs, (change: (now: PresetPrefs) => PresetPrefs) => void];

/**
 * The ⚡ Preset as state, written to its own cookie on every change.
 *
 * The preset is one choice, never merged field by field: a hybrid of this tab's amount and another
 * tab's pay coin would spend the wrong coin. So when another tab has saved a newer preset, this tab
 * takes it **whole** — on a change here, and when the tab comes back into view or focus. A cookie
 * that has not changed since this tab last looked is not adopted, so a dropped write (a blocked or
 * expired cookie) keeps this visit's choice instead of falling back to the defaults.
 */
function usePresetStore(initial: PresetPrefs): PresetStore {
  const [prefs, setPrefs] = useState(initial);
  const latest = useRef(prefs);
  /** The stored preset as this tab last saw it. */
  const seen = useRef<string | null>(null);
  const adopt = (now: PresetPrefs) => {
    const stored = cookiePrefs(now);
    const key = keyOf(stored);
    if (key === seen.current) return;
    seen.current = key;
    if (key === keyOf(now)) return;
    latest.current = stored;
    setPrefs(stored);
  };
  const adoptStored = useEffectEvent(() => adopt(latest.current));
  useEffect(() => {
    // `seen` starts empty, so a stored preset that differs from the server's is adopted after hydration.
    adoptStored();
    document.addEventListener("visibilitychange", adoptStored);
    window.addEventListener("focus", adoptStored);
    return () => {
      document.removeEventListener("visibilitychange", adoptStored);
      window.removeEventListener("focus", adoptStored);
    };
  }, []);
  const update = (change: (now: PresetPrefs) => PresetPrefs) => {
    const next = change(latest.current);
    if (keyOf(next) === keyOf(latest.current)) return;
    latest.current = next;
    setPrefs(next);
    const before = seen.current;
    writePrefs(next);
    // A refused or dropped write leaves the stored preset as it was: keep the baseline.
    if (keyOf(cookiePrefs(next)) === before) return;
    seen.current = keyOf(next);
    // Another tab wrote between this write and the read: take its preset whole.
    adopt(next);
  };
  return [prefs, update];
}

const PresetContext = createContext<PresetStore | null>(null);

/**
 * Holds the preset for every page under the shell, so the header's ⚡ carries the same figures on
 * Home, a coin page and the profile, and a change in one place is the change everywhere.
 */
export function PresetPrefsProvider({ initial, children }: Readonly<{ initial: PresetPrefs; children: ReactNode }>) {
  const store = usePresetStore(initial);
  return <PresetContext value={store}>{children}</PresetContext>;
}

/**
 * The shell's preset. Outside the provider (a block's example page, a test that mounts one screen)
 * it reads the defaults and a change is this visit's only: no cookie, and no second store listening
 * for another tab, which only the provider does.
 */
export function usePresetPrefs(): PresetStore {
  const store = useContext(PresetContext);
  const [loose, setLoose] = useState(PRESET_DEFAULT_PREFS);
  const latest = useRef(loose);
  if (store) return store;
  return [loose, (change) => {
    const next = change(latest.current);
    latest.current = next;
    setLoose(next);
  }];
}
