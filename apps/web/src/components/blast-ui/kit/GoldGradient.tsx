"use client";

import { useSyncExternalStore } from "react";
import { artworkColors } from "#web/components/blast-ui/artwork-colors.ts";

/** The gold rings on screen now. The gradient they share is drawn once, so they tell it here. */
const onScreen = new Set<Element>();
const listeners = new Set<() => void>();
let observer: IntersectionObserver | undefined;

function show(ring: Element, seen: boolean): void {
  const before = onScreen.size > 0;
  if (seen) onScreen.add(ring); else onScreen.delete(ring);
  if (before !== onScreen.size > 0) for (const listener of listeners) listener();
}

/** The ref of a gold ring: says when it comes on screen and when it leaves. */
export function goldRing(ring: Element | null): (() => void) | undefined {
  if (!ring || typeof IntersectionObserver === "undefined") return undefined;
  observer ??= new IntersectionObserver((entries) => { for (const entry of entries) show(entry.target, entry.isIntersecting); });
  observer.observe(ring);
  return () => { observer?.unobserve(ring); show(ring, false); };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * The gold of a tier-4 bonding ring. Its shine repaints the page on every frame, so it runs only
 * while a gold ring is on screen (`data-shining`, coin-motion.css).
 */
export function GoldGradient() {
  const shining = useSyncExternalStore(subscribe, () => onScreen.size > 0, () => false);
  return (
    <linearGradient data-shining={shining || undefined} gradientUnits="userSpaceOnUse" id="lr-gold" x1="0" x2="40" y1="0" y2="40">
      <stop offset="0" stopColor={artworkColors.goldStart} />
      <stop offset=".5" stopColor={artworkColors.goldLight} />
      <stop offset="1" stopColor={artworkColors.goldEnd} />
    </linearGradient>
  );
}
