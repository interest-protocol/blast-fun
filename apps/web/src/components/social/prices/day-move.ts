import type { ShownPrice } from "./shown-price.ts";

/** A full day's move. In checkpoints: `answer` of the read or the frame whose opening price it has, `price` of the price it was measured at. */
export type DayMove = Readonly<{ bps: number | null | undefined; answer: number; price: number }>;

/** The checkpoint a move was measured at: that of the price on screen, or, without one, of the server's own price (`own`). */
export const measuredAt = (shown: ShownPrice | null, own: number): number => shown?.close.provenance.checkpoint ?? own;

/**
 * Which of two answers says a coin's day once the header's time is over: the page's own last one (a stream frame, Home or
 * a sale's market) or the tiles' read. The newer price leads. At the same price, as every move beside a price on screen is,
 * the newer opening price does, and the page's on a tie, since the header showed it. The leader may have no figure: an older
 * one never comes back in its place.
 */
export function leadingDay(page: DayMove | undefined, tiles: DayMove | undefined): DayMove | undefined {
  if (page?.bps == null || !tiles) return page?.bps == null ? tiles : page;
  if (page.price !== tiles.price) return page.price > tiles.price ? page : tiles;
  return page.answer >= tiles.answer ? page : tiles;
}
