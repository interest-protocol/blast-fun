import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { createLeasedJob } from "@blast/server/lib/leased-job.ts";
import { TRADER_PNL_TICK_BUDGET_MS, TRADER_PNL_TICK_MS, type TraderPnlRefresher } from "./trader-pnl.ts";

// A tick ends within its budget plus one priced group; the lease outlives two ticks, so a process
// that stops is replaced within a minute and two processes never price at once while both are well.
const LEASE_MS = 2 * TRADER_PNL_TICK_MS + TRADER_PNL_TICK_BUDGET_MS;

/**
 * The leaderboard's refresher (`trader-pnl.ts`) in one API process at a time: each tick prices accounts
 * within the tick's budget. Every write is idempotent and never replaces a newer attempt, so a lease
 * handed over mid-tick costs repeated work only.
 */
export function createTraderPnlPublisher({ redis, namespace, visible, refresher }: Readonly<{
  redis: RedisCommands;
  namespace: string;
  visible: () => boolean;
  refresher: TraderPnlRefresher;
}>) {
  return createLeasedJob({ redis, lease: `${namespace}:home:trader-pnl:lease`, leaseMs: LEASE_MS, visible, run: refresher.tick });
}
