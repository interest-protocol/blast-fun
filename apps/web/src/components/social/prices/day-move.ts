import type { ChartPriceUpdate } from "#web/components/launchpad/chart/chart-live-price.ts";
import { repeatsFrame, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";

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

/** What a stream frame's move for the pool's price `shown` was measured with (`streamedMove`). */
export function frameMeasuredWith(stats: LiveCoinStats, shown: ChartPriceUpdate | null): MeasuredWith {
  const answer = stats.checkpoint;
  const at = shown?.provenance.checkpoint ?? -1;
  if (!shown || at <= answer) return { answer, price: answer };
  if (!repeatsFrame(stats, shown)) return { answer, price: at };
  return shown.poolKey === stats.poolKey ? { answer, price: answer, seen: at } : { answer, price: answer };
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
