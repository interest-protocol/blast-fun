"use client";

import { useSyncExternalStore } from "react";

/** The page root the boot script wrote to, or null outside a Blast UI page. */
export function blastUiRoot(): HTMLElement | null {
  return typeof document === "undefined" ? null : document.querySelector<HTMLElement>("[data-blast-ui]");
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export function mediaStore(query: string) {
  return {
    subscribe(listener: () => void) {
      const list = window.matchMedia?.(query);
      list?.addEventListener("change", listener);
      return () => list?.removeEventListener("change", listener);
    },
    snapshot: () => window.matchMedia?.(query).matches ?? false,
  };
}

const reducedMedia = mediaStore(REDUCED_MOTION_QUERY);

/** Tracks reduced motion, including changes while the interface is open. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(reducedMedia.subscribe, reducedMedia.snapshot, () => false);
}

/** True when the reader asked for reduced motion (always false on the server). */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia(REDUCED_MOTION_QUERY).matches;
}
