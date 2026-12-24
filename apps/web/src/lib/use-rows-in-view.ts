"use client";

import { useEffect, useMemo, useState } from "react";

// One observer per list. React runs the returned ref cleanup for each row
// that leaves, including when the whole list unmounts.
function rowVisibility(setKeys: (keys: ReadonlySet<string>) => void) {
  const observed = new Set<Element>();
  const seen = new Map<Element, string>();
  const publish = () => setKeys(new Set(seen.values()));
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

/** Visible data-stat keys. Null means visibility is still unknown. */
export function useRowsInView(enabled: boolean) {
  const [keys, setKeys] = useState<ReadonlySet<string> | null>(null);
  if (!enabled && keys !== null) setKeys(null);
  const rows = useMemo(() => rowVisibility(setKeys), []);
  useEffect(() => {
    // No mounted rows means there will be no intersection callback.
    if (enabled && !rows.observed.size) rows.publish();
  }, [enabled, rows]);
  return [keys, rows.observe] as const;
}
