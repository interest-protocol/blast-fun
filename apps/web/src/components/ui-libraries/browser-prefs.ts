"use client";

import { motionMode, subscribeMotionMode, useMotionMode } from "./motion-mode.ts";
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

/** Match the coin trade dock in bonding-coin.module.css, including tablet widths. */
export const stackedCoinTicket = mediaStore("(width < 80rem)");

const mouse = mediaStore("(hover: hover) and (pointer: fine)");

/** Whether the main pointer is a mouse or trackpad (false on the server and on touch screens). */
export function useHasMouse(): boolean {
  return useSyncExternalStore(mouse.subscribe, mouse.snapshot, () => false);
}

const reducedMedia = mediaStore(REDUCED_MOTION_QUERY);

/** Tracks reduced motion, including changes while the interface is open. */
export function useReducedMotion(): boolean {
  const reduced = useSyncExternalStore(reducedMedia.subscribe, reducedMedia.snapshot, () => false);
  return useMotionMode() === "Off" || reduced;
}

/** Hears every change of what `prefersReducedMotion` stands on, until the returned function runs. */
export function onMotionChange(listener: () => void): () => void {
  const offs = [subscribeMotionMode(listener), reducedMedia.subscribe(listener)];
  return () => { for (const off of offs) off(); };
}

/** True when the reader asked for reduced motion (always false on the server). */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && (motionMode() === "Off" || reducedMedia.snapshot());
}
