import { HOME_WINDOW_MS } from "@blast/core/web/contracts/home.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";

import { liveMove, streamedMove, type LiveCoinStats, type LivePeriod } from "#web/components/launchpad/coin/live-coin.ts";
import { inPeriod, moveAt, type ShownPrice } from "./shown-price.ts";

/**
 * A move over a period, a day or an hour, and the checkpoint of the read or the frame whose opening price it has (`answer`).
 * Null where that answer does not say the move of the price on screen.
 */
export type PeriodMove = Readonly<{ bps: number | null; answer: number }>;

/**
 * The stream's own move over one of its periods (`liveMove`), counted among the others as an `Opening` is. A frame has no
 * opening price, only a move. Its newest frame says when the period began, so no older answer measures a price from before that.
 */
export function frameMove(stats: LiveCoinStats | null, period: LivePeriod, shown: ShownPrice | null, now: number | null, forMs?: number): PeriodMove | undefined {
  if (!stats) return undefined;
  const periodMs = HOME_WINDOW_MS[period];
  if (!inPeriod(shown, stats.asOfMs - periodMs)) return { bps: null, answer: stats.checkpoint };
  const move = liveMove(stats, period);
  const bps = streamedMove(move, periodMs, shown, now, forMs);
  return move === undefined || bps === undefined ? undefined : { bps, answer: move.checkpoint };
}

/**
 * What one of the page's reads knows of a period: when it began, the price it opened at (`open`), the read's own move and the
 * price that is of (`bps`, `usd`), and the checkpoint of the read. `serves`: whether the read still counts,
 * and for a price of then. `beganMs`: when the coin's prices began, where the page knows it.
 * Each period keeps the newest opening price its source has sent, with its own time and checkpoint, never those of the coin's
 * price or of another period. `latest`: the source's newest answer, where that came without this period.
 */
export type Opening = Readonly<{
  fromMs: number; open: string | null; bps: number | null; usd: string | null; answer: number;
  serves: (priceAsOf?: number) => boolean; beganMs?: number | null | undefined; latest?: Readonly<{ fromMs: number; answer: number }> | undefined;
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
 * | came without this period, as when the server gave up on it        | as if its source had not answered, but  |
 * |                                                                   | for a price from before its period      |
 *
 * So an older read never stands in for a newer one, but where no read can know more. Of two of one checkpoint the one with a
 * move leads.
 */
export function periodMove(opening: Opening, shown: ShownPrice | null): PeriodMove | undefined {
  const known = opening.open !== null || opening.bps !== null;
  if (!known && youngerThan(opening)) return undefined;
  const { latest } = opening;
  if (latest && latest.answer > opening.answer && !inPeriod(shown, latest.fromMs)) return { bps: null, answer: latest.answer };
  const counts = known && opening.serves(shown?.asOfMs) && inPeriod(shown, opening.fromMs);
  return { bps: counts ? moveSince(opening, shown) : null, answer: opening.answer };
}

/**
 * Which answer says a move, wherever the page shows it: the page's own (a stream frame, Home or a sale's market) or the
 * tiles' read. The newer opening price does, whatever price came with it: beside a price on screen all are measured at that. On a tie one with a move leads one without, then the first named. The leader may have no move (`periodMove`).
 */
export function leadingMove(...moves: readonly (PeriodMove | undefined)[]): PeriodMove | undefined {
  return moves.reduce((lead, next) => {
    if (!lead || !next) return lead ?? next;
    const newer = next.answer - lead.answer || Number(next.bps !== null) - Number(lead.bps !== null);
    return newer > 0 ? next : lead;
  }, undefined);
}
