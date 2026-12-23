/** One point of a price line: `[x, value]`, where x is the price's own time. */
export type SparkPoint = readonly [x: number, value: number];

/** A pixel coordinate as the gate writes it into its paths: `toFixed(1)`. */
export function gatePixel(value: number): number {
  return Number(value.toFixed(1));
}
