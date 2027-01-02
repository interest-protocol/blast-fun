/** The frame shapes a map can take, as width over height. A few fixed ones, so a small resize moves nothing. */
export const SHAPES = [.8, 1, 1.15, 1.3, 1.5, 1.75] as const;
export type Shape = (typeof SHAPES)[number];

/** What the page keeps above and below a map that is read in one look, and the least and most a map is tall. */
const AROUND = 250;
const SHORTEST = 340;
const TALLEST = 640;
/** Narrower than this the map is a phone's: taller than wide, so the bubbles get the room. */
const NARROW = 480;

/** The shape that shows the whole map at once in this width and window. */
export function shapeFor(width: number, viewport: number): Shape {
  if (width < NARROW) return SHAPES[0];
  const height = Math.max(SHORTEST, Math.min(TALLEST, viewport - AROUND));
  return SHAPES.reduce((best, shape) => Math.abs(width / shape - height) < Math.abs(width / best - height) ? shape : best);
}
