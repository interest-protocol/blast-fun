import { randomUUID } from "node:crypto";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import { TRADER_PNL_TICK_BUDGET_MS, TRADER_PNL_TICK_MS, type TraderPnlRefresher, type TraderPnlTick } from "./trader-pnl.ts";

// A tick ends within its budget plus one priced group; the lease outlives two ticks, so a process
// that stops is replaced within a minute and two processes never price at once while both are well.
const LEASE_MS = 2 * TRADER_PNL_TICK_MS + TRADER_PNL_TICK_BUDGET_MS;

const claim = redisScript(`
local holder = redis.call('GET', KEYS[1])
if holder and holder ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return 1
`);

const release = redisScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`);

export type TraderPnlOutcome = "disabled" | "standby" | TraderPnlTick;

/**
 * The leaderboard's refresher (`trader-pnl.ts`) in one API process at a time: each tick takes or
 * keeps a Redis lease, then prices accounts within the tick's budget. Every write is idempotent
 * and never replaces a newer attempt, so a lease handed over mid-tick costs repeated work only.
 */
export function createTraderPnlPublisher(options: Readonly<{
  redis: RedisCommands;
  namespace: string;
  visible: () => boolean;
  refresher: TraderPnlRefresher;
}>) {
  const { redis, namespace, visible, refresher } = options;
  const lease = `${namespace}:home:trader-pnl:lease`;
  const holder = randomUUID();
  const shutdown = new AbortController();
  let active: Promise<TraderPnlOutcome> | undefined;
  let stopping: Promise<void> | undefined;

  async function run(): Promise<TraderPnlOutcome> {
    if (!visible() || shutdown.signal.aborted) return "disabled";
    if (await claim(redis, [lease], [holder, String(LEASE_MS)]) !== 1) return "standby";
    return refresher.tick(shutdown.signal);
  }

  return {
    tick() {
      active ??= run().finally(() => { active = undefined; });
      return active;
    },
    stop() {
      shutdown.abort();
      stopping ??= (async () => {
        await active?.catch(() => {});
        await release(redis, [lease], [holder]);
      })();
      return stopping;
    },
  };
}
