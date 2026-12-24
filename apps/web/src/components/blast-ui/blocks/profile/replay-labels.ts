import { width } from "./pnl-card.ts";

type Point = readonly [x: number, y: number];
export type LabelMark = Readonly<{ x: number; y: number; text: string }>;
export type PlacedLabel = Readonly<{ text: string; x: number; y: number; anchor: "start" | "end" }>;

export const LABEL_SIZE = 13;
/** From a mark's centre to its words: past the disc and its ring, plus the words' own height when below. */
const ABOVE = 15;
const BELOW = 23;
const GAP = 10;

/** The line's heights between two places across, its value at both edges included. */
function heightsBetween(path: readonly Point[], left: number, right: number): number[] {
  const at = (x: number) => {
    const next = path.findIndex(point => point[0] >= x);
    if (next <= 0) return path[next < 0 ? path.length - 1 : 0]![1];
    const [x0, y0] = path[next - 1]!;
    const [x1, y1] = path[next]!;
    return y0 + (y1 - y0) * (x - x0) / (x1 - x0 || 1);
  };
  return [at(left), at(right), ...path.filter(([x]) => x >= left && x <= right).map(([, y]) => y)];
}

/**
 * The words on a card's marks. Each starts or ends at its mark and sits above or below everything the line and the
 * other marks do beside it: the nearer side first, the other when words are already there. With no room it is left out.
 */
export function placeLabels(marks: readonly LabelMark[], path: readonly Point[], bounds: Readonly<{ left: number; right: number }>): PlacedLabel[] {
  const placed: (PlacedLabel & { from: number; to: number })[] = [];
  for (const { x, y, text } of marks) {
    const room = width(text) * LABEL_SIZE;
    const starts = x < (bounds.left + bounds.right) / 2;
    const from = starts ? Math.max(bounds.left, x - GAP) : Math.min(bounds.right, x + GAP) - room;
    const to = from + room;
    const heights = [y, ...heightsBetween(path, from, to)];
    const above = Math.min(...heights) - ABOVE;
    const below = Math.max(...heights) + BELOW;
    const free = (at: number) => placed.every(other => from > other.to + GAP || to < other.from - GAP || Math.abs(at - other.y) > LABEL_SIZE * 1.5);
    const at = (y - above <= below - y ? [above, below] : [below, above]).find(free);
    if (at !== undefined) placed.push({ text, from, to, x: starts ? from : to, y: at, anchor: starts ? "start" : "end" });
  }
  return placed.map(({ text, x, y, anchor }) => ({ text, x, y, anchor }));
}
