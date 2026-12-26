import { useSyncExternalStore } from "react";

/** The gold rings on the page, and whether each is on screen. The gradient they share is drawn once, so they tell it here. */
const rings = new Map<Element, boolean>();
const listeners = new Set<() => void>();
let observer: IntersectionObserver | undefined;

const anyShown = (): boolean => [...rings.values()].includes(true);

function change(write: () => void): void {
  const before = anyShown();
  write();
  if (before !== anyShown()) for (const listener of listeners) listener();
}

/** The ref of a gold ring: says when it comes on screen and when it leaves. */
export function goldRing(ring: Element | null): (() => void) | undefined {
  if (!ring || typeof IntersectionObserver === "undefined") return undefined;
  observer ??= new IntersectionObserver((entries) => change(() => {
    // A report can still arrive for a ring that has just been taken away.
    for (const { target, isIntersecting } of entries) if (rings.has(target)) rings.set(target, isIntersecting);
  }));
  rings.set(ring, false);
  observer.observe(ring);
  return () => { observer?.unobserve(ring); change(() => rings.delete(ring)); };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whether a gold ring is on screen. */
export function useGoldRingShown(): boolean {
  return useSyncExternalStore(subscribe, anyShown, () => false);
}
