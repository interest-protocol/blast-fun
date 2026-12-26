import type { MouseEvent } from "react";

/** The second tap of a double tap lands on whatever the first one uncovered. */
const DOUBLE_TAP_MS = 500;

/**
 * When a main button was last clicked, whatever that did: what the first tap of a double tap opens, closes or draws
 * again can leave another main button under the finger, so the whole page keeps one time. An ignored second tap does
 * not count, or an impatient trader would never get through.
 */
let lastClickAt = -Infinity;

/** `beganAt` is when the press began, so a slow second tap still counts as one. */
export function isSecondTap(beganAt: number): boolean {
  return beganAt - lastClickAt < DOUBLE_TAP_MS;
}

/** Call it on a click that uncovers a main button under the finger, such as Undo: the second tap of its double tap presses nothing. */
export function guardDoubleTap({ nativeEvent }: Pick<MouseEvent, "nativeEvent">): void {
  lastClickAt = nativeEvent.timeStamp;
}

/** A finger lands this close to where it was a moment ago, in px. */
const SAME_PLACE_PX = 24;

/**
 * For a sheet of rows that opens under the finger: the second tap of the double tap that opened it chooses no row. A tap
 * anywhere else on it counts at once, and so do keys and a screen reader (`detail` 0). Returns the way to stop.
 */
export function ignoreSecondTapIn(sheet: string): () => void {
  let first: Readonly<{ x: number; y: number; at: number }> | null = null;
  const onClick = (event: globalThis.MouseEvent) => {
    if (event.detail === 0 || !(event.target instanceof Element)) return;
    const { clientX: x, clientY: y, timeStamp: at } = event;
    if (!event.target.closest(sheet)) {
      first = { x, y, at };
      return;
    }
    if (first && at - first.at < DOUBLE_TAP_MS && Math.hypot(x - first.x, y - first.y) <= SAME_PLACE_PX) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  document.addEventListener("click", onClick, true);
  return () => document.removeEventListener("click", onClick, true);
}
