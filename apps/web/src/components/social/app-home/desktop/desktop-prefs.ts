"use client";

/*
 * The desktop Home's own device choices, kept like the shell's (this device's storage, every reader
 * told at once): the hotkeys ("blast.keys", the board's key) and the tab order ("blast.tabs").
 */
import { moveTab } from "./desktop-home-model.ts";
import { useSyncExternalStore } from "react";

import { DESKTOP_TAB_KEYS, DESKTOP_TAB_ORDER, type DesktopHomeTab } from "#web/components/blast-ui/blocks/home/desktop/desktop-tabs.ts";
import { DEFAULT_HOTKEYS, HOME_ACTIONS, keysInOrder, setHotkey, type HomeAction, type HomeHotkeys } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";

export const KEYS_KEY = "blast.keys";
export const TABS_KEY = "blast.tabs";

export type DesktopPrefs = Readonly<{ keys: HomeHotkeys; tabs: readonly DesktopHomeTab[] }>;
export const DEFAULT_DESKTOP_PREFS: DesktopPrefs = { keys: DEFAULT_HOTKEYS, tabs: DESKTOP_TAB_ORDER };

const ONE_KEY = /^[A-Z0-9/?.,;'[\]\\=`-]$/;

/** Written beside saved keys since Blast mode has B, so keys the reader sets from here on stay as they are. */
const KEYS_VERSION = 2;

/** Keys saved before Blast mode had B (Jose, 2026-12-25): it changes places with the buy preset, unless the reader had moved one of them. */
function giveBlastModeB(actions: Record<string, unknown>, tabs: Record<string, unknown>): void {
  if (actions.preset !== "B") return;
  const { buyMode = "T", ...others } = actions;
  const free = ![...Object.values(others), ...Object.values(tabs)].includes("T");
  if (free && buyMode === "T") Object.assign(actions, { buyMode: "B", preset: "T" });
}

/**
 * Saved keys, when every action and tab has one key and no two share it; else the board's.
 * `tabOrder` is the reader's own strip (`tabsFrom`), because a key belongs to a place in it: the
 * board's keys are dealt over that strip, so Q always reaches the tab in the first place.
 */
export function keysFrom(raw: unknown, tabOrder: readonly DesktopHomeTab[] = DESKTOP_TAB_ORDER): HomeHotkeys {
  const dealt = keysInOrder(DESKTOP_TAB_ORDER, tabOrder, DESKTOP_TAB_KEYS);
  const board: HomeHotkeys = { ...DEFAULT_HOTKEYS, tabs: dealt };
  if (typeof raw !== "object" || raw === null) return board;
  const { actions, tabs, version } = raw as Record<string, unknown>;
  if (typeof actions !== "object" || actions === null || typeof tabs !== "object" || tabs === null) return board;
  const a = { ...actions } as Record<string, unknown>;
  const t = tabs as Record<string, unknown>;
  // Retire the unused Blast mode binding. Never steal a reader's existing key.
  delete a.blast;
  if (version !== KEYS_VERSION) giveBlastModeB(a, t);
  for (const id of ["trade", "display", "more", "preset", "account", "notifications", "leaderboard", "service", "buyMode"] as const) {
    if (id in a) continue;
    const used = new Set([...Object.values(a), ...Object.values(t)]);
    a[id] = Array.from(DEFAULT_HOTKEYS.actions[id] + "FVABCDEFGHIJKLMNOPQRSTUVWXYZ").find((key) => !used.has(key));
  }
  const all = [...HOME_ACTIONS.map((id) => a[id]), ...DESKTOP_TAB_ORDER.map((id) => t[id])];
  if (!all.every((key) => typeof key === "string" && ONE_KEY.test(key)) || new Set(all).size !== all.length) return board;
  const saved: HomeHotkeys = {
    actions: Object.fromEntries(HOME_ACTIONS.map((id) => [id, a[id]])) as Record<HomeAction, string>,
    tabs: Object.fromEntries(DESKTOP_TAB_ORDER.map((id) => [id, t[id]])) as Record<DesktopHomeTab, string>,
  };
  if (!("following" in a) && !("following" in t)) return saved;
  // Saved while Following held a key: it is gone, and the three tabs take the board's Q W E. A tab
  // key the reader set themselves goes with the four-key strip; an action sitting on Q, W or E takes
  // the tab's old key, the swap the Shortcuts dialog would make.
  let keys = saved;
  for (const tab of DESKTOP_TAB_ORDER) {
    const change = setHotkey(keys, `t:${tab}`, dealt[tab]);
    if ("why" in change) return board;
    keys = change.keys;
  }
  return keys;
}

/** A saved order, when it holds each tab once; else the board's. An order saved with the old Following tab keeps the rest in place. */
export function tabsFrom(raw: unknown): readonly DesktopHomeTab[] {
  if (!Array.isArray(raw)) return DESKTOP_TAB_ORDER;
  const saved = raw.filter((tab) => tab !== "following");
  if (saved.length !== DESKTOP_TAB_ORDER.length) return DESKTOP_TAB_ORDER;
  return DESKTOP_TAB_ORDER.every((tab) => saved.includes(tab)) ? saved as DesktopHomeTab[] : DESKTOP_TAB_ORDER;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function read(key: string): unknown {
  try {
    const text = storage()?.getItem(key);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
let cached: Readonly<{ text: string; prefs: DesktopPrefs }> | null = null;
/** Choices this device would not keep (storage blocked or full): they hold for the visit. */
let unsaved: Partial<DesktopPrefs> = {};
let unsavedCount = 0;

function stored(key: string): string {
  try {
    return storage()?.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function snapshot(): DesktopPrefs {
  const text = `${stored(KEYS_KEY)}\n${stored(TABS_KEY)}\n${unsavedCount}`;
  if (cached?.text !== text) {
    // The keys are dealt over the strip in force, so an order this device would not keep still counts.
    const tabs = unsaved.tabs ?? tabsFrom(read(TABS_KEY));
    cached = { text, prefs: { tabs, keys: unsaved.keys ?? keysFrom(read(KEYS_KEY), tabs) } };
  }
  return cached.prefs;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEYS_KEY || event.key === TABS_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** This device's keys and tab order (the board's while hydrating). */
export function useDesktopPrefs(): DesktopPrefs {
  return useSyncExternalStore(subscribe, snapshot, () => DEFAULT_DESKTOP_PREFS);
}

/** One key alone, so its reader is drawn again only when that key changes. */
export function useHotkey(action: HomeAction): string {
  return useSyncExternalStore(subscribe, () => snapshot().keys.actions[action], () => DEFAULT_DESKTOP_PREFS.keys.actions[action]);
}

/** Keeps the keys or the tab order on this device and tells every reader; a refused write still holds for the visit. */
export function saveDesktopPrefs(next: Partial<DesktopPrefs>): void {
  const store = storage();
  try {
    if (!store) throw new Error("no storage");
    if (next.keys) store.setItem(KEYS_KEY, JSON.stringify({ ...next.keys, version: KEYS_VERSION }));
    if (next.tabs) store.setItem(TABS_KEY, JSON.stringify(next.tabs));
  } catch {
    unsaved = { ...unsaved, ...next };
    unsavedCount += 1;
  }
  for (const listener of listeners) listener();
}

/** A shortcut stays with its position when a tab moves. */
export function tabOrderControls({ keys, tabs }: DesktopPrefs) {
  const save = (next: readonly DesktopHomeTab[]) => saveDesktopPrefs({
    tabs: next, keys: { actions: keys.actions, tabs: keysInOrder(tabs, next, keys.tabs) },
  });
  return {
    onMove: (moved: DesktopHomeTab, to: number) => save(moveTab(tabs, moved, to)),
    onReset: () => save(DEFAULT_DESKTOP_PREFS.tabs),
    changed: tabs.some((each, index) => each !== DESKTOP_TAB_ORDER[index]),
  };
}
