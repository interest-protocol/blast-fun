import { useLayoutEffect, useRef, type RefObject } from "react";

import { EASE_DRAWER, T2, T3 } from "./motion-tokens.ts";

/** How far a view travels in: enough to say which way, short enough to read straight away. */
const TRAVEL = "1.5rem";

/** Whether the person asked for less motion. */
export function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Slides `viewRef` in each time `place` changes: from the right when it grows (a later tab, a deeper step), from
 * the left when it shrinks. The content swaps without a remount, so what it holds stays; with less motion
 * asked for it only fades. The first view does not animate.
 */
export function useSlideIn(viewRef: RefObject<HTMLElement | null>, place: number): void {
  const lastRef = useRef(place);
  useLayoutEffect(() => {
    const way = Math.sign(place - lastRef.current);
    lastRef.current = place;
    const element = viewRef.current;
    if (way === 0 || !element) return undefined;
    element.scrollTop = 0;
    if (typeof element.animate !== "function") return undefined;
    const still = reducedMotion();
    const slide = element.animate(
      [{ opacity: 0, ...(still ? {} : { transform: `translateX(calc(${way} * ${TRAVEL}))` }) }, { opacity: 1, ...(still ? {} : { transform: "none" }) }],
      { duration: still ? T2 : T3, easing: still ? "linear" : EASE_DRAWER },
    );
    return () => slide.cancel();
  }, [place, viewRef]);
}
