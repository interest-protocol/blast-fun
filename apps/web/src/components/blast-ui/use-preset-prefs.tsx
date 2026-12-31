"use client";

import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import {
  legacyCarriesPreset,
  legacyCookieLineWithoutPreset,
  parsePresetPrefs,
  presetPrefsCookieLine,
  LEGACY_PRESET_COOKIE,
  DEFAULT_PERCENTS,
  PRESET_PREFS_COOKIE,
  type PresetPrefs,
  type QuickPercents,
} from "./preset-prefs.ts";
import { presetReplaced, presetSpends, watchPresses } from "./preset-press.ts";

function cookieValue(name: string): string | undefined {
  const pair = document.cookie.split("; ").find((part) => part.startsWith(`${name}=`));
  return pair?.slice(name.length + 1);
}

/**
 * The stored preset, read exactly as the server reads it in `(app)/layout.tsx`: the preset cookie,
 * and Home's older one behind it while there is no preset cookie. Reading one and not the other is
 * how a migrated reader's figures got replaced by the defaults after hydration.
 *
 * `fallback` when the cookie cannot be read at all.
 */
function cookiePrefs(fallback: PresetPrefs): PresetPrefs {
  try {
    return parsePresetPrefs(cookieValue(PRESET_PREFS_COOKIE), cookieValue(LEGACY_PRESET_COOKIE));
  } catch {
    return fallback;
  }
}

/**
 * Moves the preset out of Home's cookie, once, on the first mount that finds it there: the figures
 * are written to the preset cookie and taken out of Home's, so "no preset cookie" stops meaning
 * "read Home's" and a later return to the default figures cannot resurrect the old ones.
 *
 * Only a reader already carrying Home's cookie is written to, so nobody new starts carrying one and
 * no first-time visitor leaves the CDN.
 */
function migrateFromHome(prefs: PresetPrefs): void {
  try {
    if (cookieValue(PRESET_PREFS_COOKIE) !== undefined) return;
    const home = cookieValue(LEGACY_PRESET_COOKIE);
    if (!legacyCarriesPreset(home)) return;
    const secure = window.location.protocol === "https:";
    const stripped = legacyCookieLineWithoutPreset(home, secure);
    document.cookie = presetPrefsCookieLine(prefs, secure);
    if (stripped !== null) document.cookie = stripped;
  } catch {
    // A refused cookie: the figures still hold for this visit, and the move is tried again next time.
  }
}

function writePrefs(prefs: PresetPrefs): void {
  try {
    document.cookie = presetPrefsCookieLine(prefs, window.location.protocol === "https:");
  } catch {
    // A refused cookie: the choice still holds for this visit.
  }
}

/**
 * Two presets are the same choice when all their figures match. Built field by field in a fixed
 * order, because the preset is constructed three ways (the defaults, the parser, `withPresetQuick`)
 * whose key orders differ, and a raw `JSON.stringify` would call equal presets different.
 */
const keyOf = (prefs: PresetPrefs) => JSON.stringify([prefs.pay, prefs.amount, prefs.amounts.sui, prefs.amounts.usdc, prefs.slippageBps, prefs.percents]);

/** What one tap of a ⚡ spends, and at what price. */
const spendOf = (prefs: PresetPrefs) => [prefs.pay, prefs.amount, prefs.slippageBps].join();

export type PresetStore = readonly [PresetPrefs, (change: (now: PresetPrefs) => PresetPrefs) => void];

/**
 * The ⚡ Preset as state, written to its own cookie on every change.
 *
 * The preset is one choice, never merged field by field: a hybrid of this tab's amount and another
 * tab's pay coin would spend the wrong coin. So when another tab has saved a newer preset, this tab
 * takes it **whole** — on a change here, and when the tab comes back into view or focus. The percents
 * spend nothing by themselves, so they are a second choice in the same cookie: a change to one of the
 * two keeps the other as last stored. A cookie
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
    if (spendOf(stored) !== spendOf(now)) presetReplaced(spendOf(stored));
    latest.current = stored;
    setPrefs(stored);
  };
  const adoptStored = useEffectEvent(() => adopt(latest.current));
  const moveFromHome = useEffectEvent(() => migrateFromHome(latest.current));
  useEffect(watchPresses, []);
  useEffect(() => {
    presetSpends(spendOf(latest.current));
    // The move happens first, so the read below sees the preset cookie rather than Home's figures.
    moveFromHome();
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
    const now = latest.current;
    const changed = change(now);
    const stored = cookiePrefs(now);
    const ownPercents = changed.percents !== now.percents;
    let next = changed;
    // Another tab stored a preset since: a change here is made over that one's other choice.
    if (keyOf(stored) !== seen.current) next = ownPercents ? change(stored) : { ...changed, percents: stored.percents };
    // Nothing changed. Percents always store: ones that read the same here can be news to another tab.
    if (keyOf(changed) === keyOf(now) && !ownPercents) return;
    if (spendOf(next) === spendOf(changed)) presetSpends(spendOf(next));
    else presetReplaced(spendOf(next));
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
export function PresetPrefsProvider({ initial, children }: Readonly<{ initial: PresetPrefs; children?: ReactNode }>) {
  const store = usePresetStore(initial);
  return <PresetContext value={store}>{children}</PresetContext>;
}

/**
 * The shell's preset. It throws outside the provider rather than falling back to the defaults: a
 * caller mounted outside would quietly show, and spend, 2 SUI instead of the trader's own figures,
 * and nothing would fail. A block's example page passes its own figures as props instead.
 */
export function usePresetPrefs(): PresetStore {
  const store = useContext(PresetContext);
  if (!store) throw new Error("usePresetPrefs needs a PresetPrefsProvider: the ⚡ preset is the shell's, and its default figures are not anyone's choice");
  return store;
}

/**
 * The trader's own percents, kept with the preset. A form outside the shell (a catalog page) starts from
 * the usual three and keeps a change for itself: a percent says what it does, so none can mislead.
 */
export function useQuickPercents(): readonly [QuickPercents, (change: (now: QuickPercents) => QuickPercents) => void] {
  const store = useContext(PresetContext);
  const [own, setOwn] = useState(DEFAULT_PERCENTS);
  if (!store) return [own, setOwn];
  const [prefs, update] = store;
  return [prefs.percents, (change) => update((now) => ({ ...now, percents: change(now.percents) }))];
}
