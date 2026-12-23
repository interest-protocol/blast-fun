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
