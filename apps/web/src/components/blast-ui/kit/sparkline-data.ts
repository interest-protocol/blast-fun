/** Which way a line went: its last value against its first. */
export type SparkTrend = "up" | "down";

/** The line and its filled area in the sparkline's 100 x 30 view, and which way it went. */
/** The line's colour from the change shown beside it; a flat or missing change leaves the line to colour itself. */
export function shownTrend(dir: "up" | "down" | "flat" | undefined): SparkTrend | undefined {
  return dir === "up" || dir === "down" ? dir : undefined;
}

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

export function sparkPaths(values: readonly number[]): SparkPaths {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const y = (value: number) => (span === 0 ? LEVEL : LOW - ((value - min) / span) * (LOW - HIGH));
  const points = values.map((value, index) => [index * (100 / (values.length - 1)), y(value)] as const);
  const at = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  let line = `M${at(...points[0]!)}`;
  for (let index = 1; index < points.length - 1; index++) {
    const [x, y] = points[index]!;
    const [nextX, nextY] = points[index + 1]!;
    line += ` Q${at(x, y)} ${at((x + nextX) / 2, (y + nextY) / 2)}`;
  }
  line += ` L${at(...points.at(-1)!)}`;
  return { line, area: `${line} L100 30 L0 30 Z`, trend: values.at(-1)! >= values[0]! ? "up" : "down" };
}

/**
 * The fewest values that make a line worth drawing.
 *
 * Two points can only ever be a straight ramp, and three barely more, so every coin with a short
 * history came out at the same angle: the line stopped reading as that coin's own history and
 * started reading as a decoration stamped on each row. Four is the first count that can show a
 * turn, which is the only thing a line this small is good for.
 */
export const SPARK_MIN_POINTS = 4;

/** Whether a coin has enough history for a line that says anything. The one gate every row uses. */
export function hasSpark(values: readonly number[] | null | undefined): values is readonly number[] {
  return values != null && values.length >= SPARK_MIN_POINTS;
}
