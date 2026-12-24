import { useSyncExternalStore } from "react";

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

/** Whether a gold ring is on screen. */
export function useGoldRingShown(): boolean {
  return useSyncExternalStore(subscribe, () => onScreen.size > 0, () => false);
}
