"use client";

import { useId, useLayoutEffect, useSyncExternalStore } from "react";

/** The unlocks each open page shows, by page; null while the page is still being read. */
const pages = new Map<string, readonly string[] | null>();
const listeners = new Set<() => void>();

function put(page: string, ids: readonly string[] | null | undefined) {
  if (ids === undefined) pages.delete(page);
  else pages.set(page, ids);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Every claimable schedule on screen, as one text so a reader renders again only when it changes; null while a page that may list one is still being read. */
export function shownUnlocks() {
  const shown = [...pages.values()];
  return shown.includes(null) ? null : shown.flat().join();
}

/** Says which claimable schedules this page lists, by id, so the notice about them does not repeat it. Null while the page loads. */
export function useUnlocksShown(ids: readonly string[] | null) {
  const page = useId();
  const key = ids && ids.join();
  // Before any notice runs, whichever of the two mounts first.
  useLayoutEffect(() => put(page, key === null ? null : key.split(",").filter(Boolean)), [page, key]);
  useLayoutEffect(() => () => put(page, undefined), [page]);
}

/** Runs its reader again when what the pages show changes. */
export function useShownUnlocks(): string | null {
  return useSyncExternalStore(subscribe, shownUnlocks, () => "");
}
