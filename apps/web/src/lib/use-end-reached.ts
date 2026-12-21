import { useCallback, useEffect, useRef, useState } from "react";

/**
 * How close the end of a list has to come before the rows after it are asked for.
 *
 * Far enough that the rows are usually there by the time the reader arrives, and near enough that a
 * first page which ends just below the fold does not ask for the second one before the reader has
 * scrolled at all: every tab that did that would read the list twice on open, for a reader who may
 * never scroll.
 */
export const END_REACHED_MARGIN_PX = 240;

/**
 * The rows after a list, as the reader reaches its end, in place of a button they have to find and
 * press (Jose, 2026-12-04: infinite scrolling instead of "Show more", phones first).
 * One deliberate exception: an open coin's holder-rewards rounds use a "Show more" button (owner request, 2026-12-18).
 *
 * Returns the ref to put on the element that marks the end of the list, which has to sit under the
 * last row and have a height of its own: an observer cannot watch a box with no area.
 *
 * `grow` is null while there is nothing more to ask for, or while the last ask is still out; that is
 * what stops a reader parked at the foot of a list from reading every page in four frames.
 * A new page position re-arms the observer even if the end stays in view, and each position only
 * asks once. Lists that can restart at the same row count include their refresh generation.
 * Filtered lists can require a new scroll per cursor once their initial read budget runs out.
 * Otherwise a visible marker could keep loading pages containing no matching rows.
 */
export function useEndReached(grow: (() => void) | null, position: number | string, marginPx: number = END_REACHED_MARGIN_PX, rootSelector?: string, waitForScroll = false) {
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const latest = useRef(grow);
  const grewAt = useRef<number | string | null>(null);
  // `grow` is read through the ref inside the observer, so only whether there is one re-arms it.
  const asking = grow !== null;
  useEffect(() => { latest.current = grow; });
  useEffect(() => {
    if (end === null || !asking || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const root = rootSelector ? end.closest(rootSelector) : null;
    const observer = new IntersectionObserver((entries) => {
      if (!active || grewAt.current === position || !entries.some((entry) => entry.isIntersecting)) return;
      grewAt.current = position;
      latest.current?.();
    }, { root, rootMargin: `${marginPx}px 0px` });
    const observe = () => observer.observe(end);
    const scroller = root ?? window;
    if (waitForScroll) scroller.addEventListener("scroll", observe, { once: true, passive: true });
    else observe();
    return () => {
      active = false;
      scroller.removeEventListener("scroll", observe);
      observer.disconnect();
    };
  }, [end, asking, position, marginPx, rootSelector, waitForScroll]);
  return useCallback((node: HTMLElement | null) => setEnd(node), []);
}
