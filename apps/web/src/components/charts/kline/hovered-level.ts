import type { TradeLevel } from "./trade-levels.ts";

/** How far, in px, the pointer may be from a level's line for its name to show: a finger gets twice a mouse's reach. */
export const levelHoverReach = (touch: boolean) => touch ? 20 : 10;

/**
 * The value of the drawn level whose line is nearest `y` within `reach`, or null. Hidden and dimmed levels draw no name,
 * so they never win over a visible line. Lines are price-pane px, as the crosshair is.
 */
export function nearestLevel(
  y: number | null | undefined,
  levels: readonly Pick<TradeLevel, "value" | "hideLine" | "dim">[],
  pixel: (value: number) => number | undefined,
  reach: number,
): number | null {
  if (y == null) return null;
  let best: number | null = null;
  let gap = reach;
  for (const { value, hideLine, dim } of levels) {
    const at = hideLine || dim ? undefined : pixel(value);
    if (at === undefined || Math.abs(at - y) > gap) continue;
    gap = Math.abs(at - y);
    best = value;
  }
  return best;
}
