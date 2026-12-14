"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The rows in view, by `data-stat` key: one IntersectionObserver over every row. A lane off screen
 * (another phone page, a hidden grid lane) has none in view.
 */
export function useRowsInView(enabled: boolean): readonly [ReadonlySet<string> | null, (node: HTMLElement | null) => (() => void) | undefined] {
  // null means visibility is unknown. An empty set means no row is in view.
  const [keys, setKeys] = useState<ReadonlySet<string> | null>(null);
  if (!enabled && keys !== null) setKeys(null);
  const observed = useRef(new Set<Element>());
  const seen = useRef(new Map<Element, string>());
  const observer = useRef<IntersectionObserver | null>(null);
  const publish = useCallback(() => setKeys(new Set(seen.current.values())), []);
  const observe = useCallback((node: HTMLElement | null) => {
    const key = node?.dataset.stat;
    if (!node || !key) return undefined;
    if (typeof IntersectionObserver !== "function") {
      seen.current.set(node, key);
      publish();
      return () => { if (seen.current.delete(node)) publish(); };
    }
    const watching = observer.current ?? new IntersectionObserver((entries) => {
      let changed = false;
      for (const { target, isIntersecting } of entries) {
        const at = (target as HTMLElement).dataset.stat;
        if (!at || !observed.current.has(target)) continue;
        if (isIntersecting && !seen.current.has(target)) { seen.current.set(target, at); changed = true; }
        if (!isIntersecting && seen.current.delete(target)) changed = true;
      }
      if (changed || !seen.current.size) publish();
    });
    observer.current = watching;
    observed.current.add(node);
    watching.observe(node);
    return () => {
      watching.unobserve(node);
      observed.current.delete(node);
      if (!observed.current.size) watching.disconnect();
      if (seen.current.delete(node) || !observed.current.size) publish();
    };
  }, [publish]);
  useEffect(() => {
    // No mounted rows means there will be no intersection callback.
    if (enabled && !observed.current.size) publish();
  }, [enabled, publish]);
  return [keys, observe];
}
