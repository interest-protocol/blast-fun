import type { ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";

/** What a move was measured with, in checkpoints. */
export type MeasuredWith = Readonly<{
  /** Of the read or the frame whose opening price it has. */
  answer: number;
  /** Of the price it was measured at. */
  price: number;
  /** Of the last read that found that same price again. */
  seen?: number;
}>;
/** A full day's move, and what it was measured with. */
export type DayMove = MeasuredWith & Readonly<{ bps: number | null | undefined }>;

/** What a stream frame's own move was measured with (`streamedMove`): its own price, which a later read of the pool (`shown`) can find again. A trade at the same price has a cursor, and is new. */
export function frameMeasuredWith(stats: LiveCoinStats, shown: ChartPriceUpdate | null): MeasuredWith {
  const answer = stats.checkpoint;
  const at = shown?.provenance.checkpoint ?? -1;
  const again = at > answer && shown!.cursor === null && shown!.poolKey === stats.poolKey && shown!.price === stats.price;
  return { answer, price: answer, ...(again && { seen: at }) };
}

/**
 * Which of two answers says a coin's day once the header's time is over: the page's own last one (a stream frame, Home or
 * a sale's market) or the tiles' read. The newer price leads. At the same price the newer opening price does, and the
 * page's on a tie, since the header showed it. The leader may have no figure: an older one never comes back in its place.
 */
export function leadingDay(page: DayMove | undefined, tiles: DayMove | undefined): DayMove | undefined {
  if (page?.bps == null || !tiles) return page?.bps == null ? tiles : page;
  if (page.price > tiles.price) return page;
  if ((page.seen ?? page.price) < tiles.price) return tiles;
  return page.answer >= tiles.answer ? page : tiles;
}
