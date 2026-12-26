"use client";

import { useSyncExternalStore } from "react";

import { deviceStore } from "#web/components/ui-libraries/device-store.ts";

import { DEFAULT_SOCIAL_EXPLORER, isSocialExplorer, type SocialExplorer } from "@blast/core/modules/social/contracts/settings.ts";

/**
 * Per-device preferences outside the shell's no-flash set (`prefs.ts`):
 *
 * - `celebrate`: Settings → Notifications → "Celebrations" (quiet presale
 *   funding and migration notices), on by default. Per device, as the
 *   prototype keeps it (FEATURE-MAP §7, §19).
 * - `explorer`: where transaction links open, Suiscan by default. A
 *   signed-in account's choice is stored on the server (`PUT
 *   /api/social/me/settings`) and copied here whenever it is read or saved,
 *   so every page can build links without a request; a visitor's choice
 *   lives only here.
 * - `buyAlerts`: Settings → Appearance → "Show trader names"
 *   (every public Blast account on the live tape shows its callsign and face, not a short
 *   wallet address), on by default.
 * - `cursorGlow`: Settings → Appearance → "Mouse glow" (a light that trails
 *   the mouse), off by default (Jose, 2026-12-24).
 * - `oneBuy`: Settings → Transactions → "Prevent double buys" (in Blast mode a
 *   coin takes no second buy while one is on its way), off by default: every
 *   click buys (Jose, 2026-12-25).
 *
 * Stored in `localStorage` under the prototype's `blast.<name>` keys as JSON.
 * Storage may be missing or refuse writes (private windows): reads fall back
 * to the defaults and the choice holds for the page's life. The server
 * snapshot is the defaults, so hydration matches and the stored values
 * arrive in the next render. The page's copy is a zustand store (OA-28 M6).
 */
export type DevicePrefs = Readonly<{ celebrate: boolean; explorer: SocialExplorer; buyAlerts: boolean; cursorGlow: boolean; oneBuy: boolean }>;
export type DevicePrefName = keyof DevicePrefs;

export const DEVICE_PREF_KEYS: Readonly<Record<DevicePrefName, string>> = {
  celebrate: "blast.celebrate",
  explorer: "blast.explorer",
  buyAlerts: "blast.buyAlerts",
  cursorGlow: "blast.cursorGlow",
  oneBuy: "blast.oneBuy",
};

const DEVICE_PREF_NAMES = Object.keys(DEVICE_PREF_KEYS) as DevicePrefName[];

export const DEFAULT_DEVICE_PREFS: DevicePrefs = Object.freeze({ celebrate: true, explorer: DEFAULT_SOCIAL_EXPLORER, buyAlerts: true, cursorGlow: false, oneBuy: false });

type PrefStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function parsed(storage: PrefStorage | null, key: string): unknown {
  try {
    const raw = storage?.getItem(key);
    return raw === null || raw === undefined ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** The stored preferences; anything missing or malformed reads as its default. */
export function readDevicePrefs(storage: PrefStorage | null): DevicePrefs {
  const celebrate = parsed(storage, DEVICE_PREF_KEYS.celebrate);
  const explorer = parsed(storage, DEVICE_PREF_KEYS.explorer);
  const buyAlerts = parsed(storage, DEVICE_PREF_KEYS.buyAlerts);
  const cursorGlow = parsed(storage, DEVICE_PREF_KEYS.cursorGlow);
  const oneBuy = parsed(storage, DEVICE_PREF_KEYS.oneBuy);
  return {
    celebrate: typeof celebrate === "boolean" ? celebrate : DEFAULT_DEVICE_PREFS.celebrate,
    explorer: isSocialExplorer(explorer) ? explorer : DEFAULT_DEVICE_PREFS.explorer,
    buyAlerts: typeof buyAlerts === "boolean" ? buyAlerts : DEFAULT_DEVICE_PREFS.buyAlerts,
    cursorGlow: typeof cursorGlow === "boolean" ? cursorGlow : DEFAULT_DEVICE_PREFS.cursorGlow,
    oneBuy: typeof oneBuy === "boolean" ? oneBuy : DEFAULT_DEVICE_PREFS.oneBuy,
  };
}

/**
 * Writes one preference; false when storage refused it. The in-memory value still holds, and the older stored one is
 * dropped, so a choice that was changed here never comes back.
 */
export function writeDevicePref<Name extends DevicePrefName>(
  storage: PrefStorage | null,
  name: Name,
  value: DevicePrefs[Name],
): boolean {
  try {
    if (!storage) return false;
    storage.setItem(DEVICE_PREF_KEYS[name], JSON.stringify(value));
    return true;
  } catch {
    try { storage?.removeItem(DEVICE_PREF_KEYS[name]); } catch { /* A storage that refuses this too is not read either. */ }
    return false;
  }
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const prefs = deviceStore(() => readDevicePrefs(storage()));

function subscribe(listener: () => void): () => void {
  const off = prefs.subscribe(listener);
  // Another tab's change: read that one again (all of them after a clear), and tell this reader (each reader hears it
  // from its own listener). The others keep this page's choice, which storage may have refused.
  const onStorage = (event: StorageEvent) => {
    const name = DEVICE_PREF_NAMES.find((each) => DEVICE_PREF_KEYS[each] === event.key);
    if (event.key && !name) return;
    const stored = readDevicePrefs(storage());
    prefs.hold(name ? { ...prefs.get(), [name]: stored[name] } : stored);
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    off();
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * This device's preferences now, for code that runs on an event rather than
 * in render (a confirmed transaction's link). Render reads `useDevicePrefs`.
 */
export function currentDevicePrefs(): DevicePrefs {
  return prefs.get();
}

/** This device's preferences (the defaults while hydrating). */
export function useDevicePrefs(): DevicePrefs {
  return useSyncExternalStore(subscribe, prefs.get, () => DEFAULT_DEVICE_PREFS);
}

/** Sets one preference on this device and tells every reader. */
export function setDevicePref<Name extends DevicePrefName>(name: Name, value: DevicePrefs[Name]): void {
  const current = prefs.get();
  if (current[name] === value) return;
  const next = { ...current, [name]: value };
  writeDevicePref(storage(), name, value);
  prefs.set(next);
}
