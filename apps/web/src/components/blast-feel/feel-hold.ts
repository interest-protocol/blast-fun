/**
 * Hold to blast, as arithmetic (FEEL-LAYER.md §2).
 *
 * Hold a Blast button and it charges: $50 → $100 → $500 → $1,000, never past
 * the viewer's USDC, one step of pink glow each. Let go and
 * that amount is sent.
 *
 * Every threshold lives here as pure functions, so the hold is testable without
 * a browser. `use-feel-hold.ts` drives them from React.
 */

/** The ladder, in whole dollars. */
export const FEEL_HOLD_AMOUNTS_USD: readonly number[] = [50, 100, 500, 1000];
/** How long a press must last before the charge begins. */
export const FEEL_HOLD_ARM_MS = 220;
/** How long each amount holds before the next. */
export const FEEL_HOLD_STEP_MS = 650;
/** Drag further than this from the press point and the charge is off. */
export const FEEL_HOLD_CANCEL_PX = 40;
/** The one-shot click swallow gives up after this, so a missing click cannot wedge it. */
export const FEEL_SWALLOW_CLICK_MS = 400;

/**
 * The next level, or null when the charge has gone as far as it can: the ladder
 * has run out, or the next amount is more than the viewer holds.
 */
export function nextHoldLevel(level: number, availableUsd: number, amounts: readonly number[] = FEEL_HOLD_AMOUNTS_USD): number | null {
  const next = level + 1;
  if (next >= amounts.length) return null;
  const amount = amounts[next];
  if (amount === undefined || amount > availableUsd) return null;
  return next;
}

/** The amount a level stands for; the first rung when the level is out of range. */
export function holdAmountUsd(level: number, amounts: readonly number[] = FEEL_HOLD_AMOUNTS_USD): number {
  return amounts[Math.min(Math.max(level, 0), amounts.length - 1)] ?? 0;
}

/**
 * Whether a charge may start at all: the first rung has to be affordable. Below
 * it the press stays a plain press and the button keeps its own behaviour.
 */
export function canStartHold(availableUsd: number, amounts: readonly number[] = FEEL_HOLD_AMOUNTS_USD): boolean {
  const first = amounts[0];
  return first !== undefined && first <= availableUsd;
}

/** Dragged far enough from the press point to call it off. */
export function holdCancelled(dx: number, dy: number, radiusPx: number = FEEL_HOLD_CANCEL_PX): boolean {
  return Math.hypot(dx, dy) > radiusPx;
}
