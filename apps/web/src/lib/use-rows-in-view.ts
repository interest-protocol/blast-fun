"use client";

import { useEffect, useMemo, useState } from "react";

import { scheduleDelay } from "./schedule-delay.ts";

// One observer per list. React runs the returned ref cleanup for each row
// that leaves, including when the whole list unmounts.
function rowVisibility(setKeys: (keys: ReadonlySet<string>) => void, restMs: number) {
  const observed = new Set<Element>();
  const seen = new Map<Element, string>();
  const report = () => setKeys(new Set(seen.values()));
  let cancel = () => {};
  const publish = () => {
    cancel();
    if (restMs > 0) cancel = scheduleDelay(report, restMs);
    else report();
  };
  let observer: IntersectionObserver | undefined;

  function update(entries: IntersectionObserverEntry[]) {
    let changed = false;
    for (const { target, isIntersecting } of entries) {
      const key = (target as HTMLElement).dataset.stat;
      if (!key || !observed.has(target)) continue;
      if (isIntersecting && !seen.has(target)) { seen.set(target, key); changed = true; }
      if (!isIntersecting && seen.delete(target)) changed = true;
    }
    if (changed || !seen.size) publish();
  }

  function observe(node: HTMLElement | null) {
    const key = node?.dataset.stat;
    if (!node || !key) return;
    observed.add(node);
    if (typeof IntersectionObserver === "function") {
      observer ??= new IntersectionObserver(update);
      observer.observe(node);
    } else {
      seen.set(node, key);
      publish();
    }
    return () => {
      observer?.unobserve(node);
      observed.delete(node);
      if (!observed.size) observer?.disconnect();
      if (seen.delete(node) || !observed.size) publish();
    };
  }
  return { observe, observed, publish };
}

/** Visible data-stat keys, told once they stand still for `restMs`. Null means visibility is still unknown. */
export function useRowsInView(enabled: boolean, restMs = 0) {
  const [keys, setKeys] = useState<ReadonlySet<string> | null>(null);
  if (!enabled && keys !== null) setKeys(null);
  const rows = useMemo(() => rowVisibility(setKeys, restMs), [restMs]);
  useEffect(() => {
    // No mounted rows means there will be no intersection callback.
    if (enabled && !rows.observed.size) rows.publish();
  }, [enabled, rows]);
  return [keys, rows.observe] as const;
}
