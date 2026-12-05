

import { WORKLOAD_ROUTES } from "@blast/core/modules/read-routing/resources.ts";

import type { ChartRoundUpdate } from "../chart/chart-live-round";
import type { BidderCount } from "../coin/CoinExecution";
import { atomsGrouped } from "@blast/core/web/format.ts";

export const sui = (atoms: bigint) => `${atomsGrouped(atoms, 9)} SUI`;

/** The page's indexed count until a pushed round from a later checkpoint replaces it. */
export function liveBidderCount(bidders: BidderCount, pushed: ChartRoundUpdate | null): Readonly<{ count: number; stale: boolean }> {
  const checkpoint = pushed?.provenance.checkpoint ?? null;
  if (!pushed || !bidders.live || pushed.poolKey !== bidders.live.poolKey || checkpoint === null || checkpoint <= (bidders.live.checkpoint ?? -1)) return bidders;
  const { lagMs } = pushed.provenance;
  // A pushed round with no lag reported has unknown freshness, which is not the same as
  // fresh: say it may be behind rather than presenting it as current.
  return { count: pushed.openingRound.bidderCount, stale: lagMs === null || lagMs > WORKLOAD_ROUTES.market.maxLagMs };
}

/**
 * When the round-end reads go out. Every tab on a coin reaches the end on the same second, so the first ask is
 * spread over `spreadMs`; an ask with no answer (a failed refresh) is repeated after `retryMs`, doubling to
 * `retryCapMs`, each gap jittered. Tests shorten them.
 */
export const roundReadTiming = { spreadMs: 5_000, retryMs: 15_000, retryCapMs: 120_000 };
