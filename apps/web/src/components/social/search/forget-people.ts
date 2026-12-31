"use client";

import { useEffect } from "react";

/** The coins picked in Home's search, newest first (`readPicks`). */
export const PICKS_KEY = "blast.srRecent";
/** Where the sheet kept every picked name. A callsign in it can't be told from a sale's name, so nothing of it is kept. */
const MIXED_RECENTS_KEY = "blast.recents";

/**
 * Erases the people that earlier versions kept on this device: they can go private later, and the device can
 * change hands. What it can't read goes too.
 */
export function forgetPeople(storage: Pick<Storage, "getItem" | "setItem" | "removeItem">): void {
  if (storage.getItem(MIXED_RECENTS_KEY) !== null) storage.removeItem(MIXED_RECENTS_KEY);
  const stored = storage.getItem(PICKS_KEY);
  if (stored === null) return;
  let picks: unknown;
  try {
    picks = JSON.parse(stored);
  } catch {
    picks = null;
  }
  const coins = Array.isArray(picks) ? picks.filter((pick) => typeof pick?.key === "string" && pick.key.startsWith("c:") && pick.face?.kind === "coin") : [];
  if (!Array.isArray(picks) || coins.length < picks.length) storage.setItem(PICKS_KEY, JSON.stringify(coins));
}

/**
 * On every page, and again whenever a tab still open on an older version writes them back. Both can go once no such tab
 * is left.
 */
export function ForgetPeople(): null {
  useEffect(() => {
    const forget = (event?: StorageEvent) => {
      // A null key: the storage was cleared.
      if (event && event.key !== MIXED_RECENTS_KEY && event.key !== PICKS_KEY) return;
      try {
        forgetPeople(window.localStorage);
      } catch {
        // No storage: nothing is kept.
      }
    };
    forget();
    window.addEventListener("storage", forget);
    return () => window.removeEventListener("storage", forget);
  }, []);
  return null;
}
