/**
 * Which figure every phone row shows this turn.
 *
 * A list is for comparing, so a column shows one measure at a time: every row shows its volume, then
 * every row shows its holders, all on the one clock (Jose, 2026-12-28). Until then each coin ranked its
 * own figures, so one row showed holders beside another showing volume, and neither could be compared.
 * A coin without the figure of this turn leaves its place empty rather than showing a different one.
 */
export const TURNING = ["volume", "holders"] as const;

export type TurningFigure = (typeof TURNING)[number];

/** The same answer for every row on the same turn. A still clock holds on turn 0, so every row holds on volume. */
export function figureOnTurn(turn: number): TurningFigure {
  const step = Number.isFinite(turn) ? Math.max(0, Math.trunc(turn)) : 0;
  return TURNING[step % TURNING.length]!;
}
