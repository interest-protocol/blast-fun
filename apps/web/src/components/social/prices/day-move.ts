import { HOME_WINDOW_MS } from "@blast/core/web/contracts/home.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";

import { streamedMove, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { inPeriod, moveAt, type ShownPrice } from "./shown-price.ts";

/**
 * A move over a period, a day or an hour. In checkpoints: `answer` of the read or the frame whose opening price it has,
 * `price` of the price it was measured at. Null where that answer does not say the move of the price on screen.
 */
export type PeriodMove = Readonly<{ bps: number | null; answer: number; price: number }>;

/** The checkpoint a move was measured at: that of the price on screen, or, without one, of the server's own price (`own`). */
export const measuredAt = (shown: ShownPrice | null, own: number): number => shown?.close.provenance.checkpoint ?? own;

/**
 * The stream's own move over one of its periods (`streamedMove`), counted among the others as an `Opening` is. A frame has no
 * opening price, only a move, and none where nothing traded in the hour before the period: that says nothing of a move, and is
 * not counted. Any frame says when its period began, so no older answer measures a price from before that.
 */
export function frameMove(stats: LiveCoinStats | null, changeBps: number | null | undefined, periodMs: number, shown: ShownPrice | null, now: number | null, forMs?: number): PeriodMove | undefined {
  if (!stats) return undefined;
  const bps = inPeriod(shown, stats.asOfMs - periodMs) ? streamedMove(stats, changeBps, periodMs, shown, now, forMs) : null;
  return bps === undefined ? undefined : { bps, answer: stats.checkpoint, price: measuredAt(shown, stats.checkpoint) };
}

/** Its day. */
export const frameDay = (stats: LiveCoinStats | null, shown: ShownPrice | null, now: number | null, forMs?: number) => frameMove(stats, stats?.changeBps, HOME_WINDOW_MS["24h"], shown, now, forMs);

/**
 * What one of the page's reads knows of a period: when it began, the price it opened at (`open`), the read's own move and the
 * price that is of (`bps`, `usd`), and the checkpoints of the read and of that price. `serves`: whether the read still counts,
 * and for a price of then. `beganMs`: when the coin's prices began, where the page knows it.
 */
export type Opening = Readonly<{
  fromMs: number; open: string | null; bps: number | null; usd: string | null; answer: number; price: number;
  serves: (priceAsOf?: number) => boolean; beganMs?: number | null | undefined;
}>;

/** Whether the coin had no price yet when the period began, so that no read can have one. */
const youngerThan = ({ fromMs, beganMs }: Opening) => beganMs != null && beganMs > fromMs;

/** From the exact opening price where there is one, else the read's own move taken to the price on screen (`moveAt`). */
function moveSince({ open, bps, usd }: Opening, shown: ShownPrice | null): number | null {
  if (!shown) return bps ?? changeBps(usd, open);
  return open === null ? moveAt(shown, bps, usd) : changeBps(shown.usd, open);
}

/**
 * What a read says of the period at the price on screen. This is the one rule for every read, and `leadingMove` picks among them:
 *
 * | The newest read                                                   | What the page shows                     |
 * | ----------------------------------------------------------------- | --------------------------------------- |
 * | has the opening price, and it counts                              | the move from it                        |
 * | is too old, or is the tiles' own and its refresh failed           | a dash, until a newer answer            |
 * | began its period after a price that waits for proof               | a dash, until that is proven            |
 * | has no opening price, of a coin that is older than the period     | a dash, until a newer answer            |
 * | has no opening price, of a coin that is younger than the period   | what the read before it says, if any    |
 *
 * So an older read never stands in for a newer one, but where no read can know more. Of two of one checkpoint the one with a
 * move leads.
 */
export function periodMove(opening: Opening, shown: ShownPrice | null): PeriodMove | undefined {
  const known = opening.open !== null || opening.bps !== null;
  if (!known && youngerThan(opening)) return undefined;
  const counts = known && opening.serves(shown?.asOfMs) && inPeriod(shown, opening.fromMs);
  return { bps: counts ? moveSince(opening, shown) : null, answer: opening.answer, price: measuredAt(shown, opening.price) };
}

/**
 * Which answer says a move, wherever the page shows it: the page's own (a stream frame, Home or a sale's market) or the
 * tiles' read. The newer price leads. At the same price, as every move beside a price on screen is, the newer opening price
 * does. On a tie one with a move leads one without, then the first named. The leader may have no move (`periodMove`).
 */
export function leadingMove(...moves: readonly (PeriodMove | undefined)[]): PeriodMove | undefined {
  return moves.reduce((lead, next) => {
    if (!lead || !next) return lead ?? next;
    const newer = next.price - lead.price || next.answer - lead.answer || Number(next.bps !== null) - Number(lead.bps !== null);
    return newer > 0 ? next : lead;
  }, undefined);
}
