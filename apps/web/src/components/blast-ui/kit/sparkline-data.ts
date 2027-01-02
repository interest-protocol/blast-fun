/** Which way a line went: its last value against its first. */
export type SparkTrend = "up" | "down";

/** The line and its filled area in the sparkline's 100 x 30 view, and which way it went. */
export type SparkPaths = Readonly<{ line: string; area: string; trend: SparkTrend }>;

/**
 * The board's `sparkD`: the values across the view's height, evenly spaced over x 0 to 100, joined
 * by quadratic curves through the midpoints, coordinates to one decimal. Needs two or more values,
 * and callers gate on `hasSpark` first.
 *
 * The line keeps clear of the view's top and bottom (`HIGH` to `LOW` of its 30), so a coin that ran hard reads as a
 * strong move rather than as a line clipped flat along the edge of its box. A series with no range
 * at all is centred: dividing by a stand-in span used to drop every value onto the floor, drawing a
 * coin that held its price as one that had crashed to nothing.
 */
const HIGH = 5;
const LOW = 26;
const LEVEL = (HIGH + LOW) / 2;

export function sparkPoints(values: readonly number[]) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const y = (value: number) => (span === 0 ? LEVEL : LOW - ((value - min) / span) * (LOW - HIGH));
  return values.map((value, index) => [index * (100 / (values.length - 1)), y(value)] as const);
}

type Points = ReturnType<typeof sparkPoints>;

/** A new sample starts at the old endpoint. Collapse removed samples onto the new endpoint. */
export function blendPoints(from: Points, to: Points, progress: number): Points {
  return Array.from({ length: Math.max(from.length, to.length) }, (_, index) => {
    const [x, y] = from[index] ?? from.at(-1)!;
    const [endX, endY] = to[index] ?? to.at(-1)!;
    return [x + (endX - x) * progress, y + (endY - y) * progress] as const;
  });
}

export function sparkShape(points: Points) {
  const at = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  let line = `M${at(...points[0]!)}`;
  for (let index = 1; index < points.length - 1; index++) {
    const [x, y] = points[index]!;
    const [nextX, nextY] = points[index + 1]!;
    line += ` Q${at(x, y)} ${at((x + nextX) / 2, (y + nextY) / 2)}`;
  }
  line += ` L${at(...points.at(-1)!)}`;
  return { line, area: `${line} L100 30 L0 30 Z` };
}

export function sparkPaths(values: readonly number[]): SparkPaths {
  return { ...sparkShape(sparkPoints(values)), trend: values.at(-1)! >= values[0]! ? "up" : "down" };
}

/** Two observed prices are enough to draw a line. Never synthesize a starting price. */
export const SPARK_MIN_POINTS = 2;

/** Whether a coin has enough history for a line that says anything. The one gate every row uses. */
export function hasSpark(values: readonly number[] | null | undefined): values is readonly number[] {
  return values != null && values.length >= SPARK_MIN_POINTS;
}
