import { HOME_WINDOW_MS } from "@blast/core/web/contracts/home.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";

import { streamedMove, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { inPeriod, moveAt, type ShownPrice } from "./shown-price.ts";

/**
 * A move over a period, a day or an hour. In checkpoints: `answer` of the read or the frame whose opening price it has,
 * `price` of the price it was measured at. Null where that answer has an opening price, but does not say the move of the price
 * on screen: it is too old, its refresh failed, or that price is from before the period. An answer without an opening price for
 * the period is no `PeriodMove` at all.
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

/** An hour in one of the page's answers: when it began, its move, the price that was measured at and the one the hour opened at, and the checkpoints of the answer and of that price. `serves`: whether that opening price is good, and for a price of then. */
export type HourMove = Readonly<{ fromMs: number; bps: number | null; usd: string | null; open: string | null; answer: number; price: number; serves: (priceAsOf?: number) => boolean }>;

/** From its exact opening price where there is one, which also says the hour of a coin whose last trade was before it. */
function hourAt({ fromMs, bps, usd, open, serves }: HourMove, shown: ShownPrice | null): number | null {
  if (!serves(shown?.asOfMs) || !inPeriod(shown, fromMs)) return null;
  return open === null || !shown ? moveAt(shown, bps ?? changeBps(usd, open), usd) : changeBps(shown.usd, open);
}

/** That hour at the price on screen. */
export function hourMove(hour: HourMove, shown: ShownPrice | null): PeriodMove | undefined {
  return hour.bps === null && hour.open === null ? undefined : { bps: hourAt(hour, shown), answer: hour.answer, price: measuredAt(shown, hour.price) };
}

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
