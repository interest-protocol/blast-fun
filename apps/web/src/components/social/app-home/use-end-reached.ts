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
 *
 * Returns the ref to put on the element that marks the end of the list, which has to sit under the
 * last row and have a height of its own: an observer cannot watch a box with no area.
 *
 * `grow` is null while there is nothing more to ask for, or while the last ask is still out; that is
 * what stops a reader parked at the foot of a list from reading every page in four frames. `shown`
 * is how many rows are on screen now. It does two things. The observer only reports a crossing, so
 * an end that stays in view after a growth never reports again; re-arming when `shown` changes is
 * what keeps the next rows coming while the reader holds still at the bottom. And it is the one
 * growth each value of `shown` gets: however often this re-arms, and whatever `grow`'s identity does
 * between renders, the rows after these are asked for once.
 */
export function useEndReached(grow: (() => void) | null, shown: number, marginPx: number = END_REACHED_MARGIN_PX) {
  const [end, setEnd] = useState<HTMLElement | null>(null);
  const latest = useRef(grow);
  const grewAt = useRef<number | null>(null);
  // `grow` is read through the ref inside the observer, so only whether there is one re-arms it.
  const asking = grow !== null;
  useEffect(() => { latest.current = grow; });
  useEffect(() => {
    if (end === null || !asking || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting) || grewAt.current === shown) return;
      grewAt.current = shown;
      latest.current?.();
    }, { rootMargin: `${marginPx}px 0px` });
    observer.observe(end);
    return () => observer.disconnect();
  }, [end, asking, shown, marginPx]);
  return useCallback((node: HTMLElement | null) => setEnd(node), []);
}
