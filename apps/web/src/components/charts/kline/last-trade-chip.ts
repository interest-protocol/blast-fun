/**
 * The last trade's chip over the plot, in rem as its CSS (`.print`): its rows, how far its right end passes its candle,
 * its least width, its gap to a line's name, and its line down to the candle.
 */
const CHIP = { top: 1.5, bottom: 3.25, past: .625, width: 13, gap: .375, line: { from: 3.875, most: 2.625 } } as const;

/** The rows the chip covers, in px. */
export const chipRows = (rem: number) => ({ top: CHIP.top * rem, bottom: CHIP.bottom * rem });

/** Where the chip over a candle at `x` starts, in px: a name that ends left of it shares its rows without meeting it. */
export const chipStart = (x: number, rem: number) => Math.max(0, x + (CHIP.past - CHIP.width - CHIP.gap) * rem);

/** Where the chip ends (`x`, as CSS), and the px of its line to its candle; `attached` when it stands over that candle. */
export type ChipPlace = Readonly<{ x: string; attached: boolean; line: number }>;

/**
 * The chip stands over its candle, or else at the plot's right end. A line's name in its rows is never covered: the chip
 * stands left of `names`, where the first of them starts, and is not drawn (null) where that leaves it no room.
 */
export function chipPlace(candle: Readonly<{ x: number; y: number }> | null, names: number | null, rem: number): ChipPlace | null {
  const end = names === null ? Infinity : names - CHIP.gap * rem;
  if (candle && Math.max(candle.x + CHIP.past * rem, CHIP.width * rem) <= end) {
    const line = candle.y - CHIP.line.from * rem;
    return { x: `${candle.x}px`, attached: true, line: Math.max(0, Math.min(CHIP.line.most * rem, line)) };
  }
  if (names === null) return { x: "calc(100% - 5rem)", attached: false, line: 0 };
  return end < CHIP.width * rem ? null : { x: `${end - CHIP.past * rem}px`, attached: false, line: 0 };
}
