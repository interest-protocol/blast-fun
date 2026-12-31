import { HOME_WINDOW_MS } from "@blast/core/web/contracts/home.ts";

import { streamedMove, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { ShownPrice } from "./shown-price.ts";

/**
 * A move over a period, a day or an hour. In checkpoints: `answer` of the read or the frame whose opening price it has,
 * `price` of the price it was measured at. Null where that opening price is the one to use, but does not say the move.
 */
export type PeriodMove = Readonly<{ bps: number | null; answer: number; price: number }>;

/** The checkpoint a move was measured at: that of the price on screen, or, without one, of the server's own price (`own`). */
export const measuredAt = (shown: ShownPrice | null, own: number): number => shown?.close.provenance.checkpoint ?? own;

/** The stream's own move over one of its periods (`streamedMove`). Undefined where the frame says nothing of the price on screen. */
export function frameMove(stats: LiveCoinStats | null, changeBps: number | null | undefined, periodMs: number, shown: ShownPrice | null, now: number | null, forMs?: number): PeriodMove | undefined {
  const bps = streamedMove(stats, changeBps, periodMs, shown, now, forMs);
  return !stats || bps === undefined ? undefined : { bps, answer: stats.checkpoint, price: measuredAt(shown, stats.checkpoint) };
}

/** Its day. */
export const frameDay = (stats: LiveCoinStats | null, shown: ShownPrice | null, now: number | null, forMs?: number) => frameMove(stats, stats?.changeBps, HOME_WINDOW_MS["24h"], shown, now, forMs);

/**
 * Which answer says a move, wherever the page shows it: the page's own (a stream frame, Home or a sale's market) or the
 * tiles' read. The newer price leads. At the same price, as every move beside a price on screen is, the newer opening price
 * does, and the first named on a tie. The leader may have no figure: an older one never comes back in its place.
 */
export function leadingMove(...moves: readonly (PeriodMove | undefined)[]): PeriodMove | undefined {
  return moves.reduce((lead, next) => {
    if (!lead || !next) return lead ?? next;
    return (next.price - lead.price || next.answer - lead.answer) > 0 ? next : lead;
  }, undefined);
}
