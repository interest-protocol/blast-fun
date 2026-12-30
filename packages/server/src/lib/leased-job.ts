import { randomUUID } from "node:crypto";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";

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

/**
 * A repeating job that one API process runs at a time: each tick takes or keeps a Redis lease, then runs. A lease can
 * change hands while a run goes on, so the job's writes must be right when two processes make them. The lease outlives
 * two ticks, so a process that stops is replaced soon.
 */
export function createLeasedJob<Outcome>(options: Readonly<{
  redis: RedisCommands;
  lease: string;
  leaseMs: number;
  visible: () => boolean;
  run: (signal: AbortSignal) => Promise<Outcome>;
  /** What a run left going, waited for before the lease is given up. */
  settled?: () => Promise<void>;
}>) {
  const { redis, lease, leaseMs, visible, run, settled } = options;
  const holder = randomUUID();
  const shutdown = new AbortController();
  let active: Promise<Outcome | "disabled" | "standby"> | undefined;
  let stopping: Promise<void> | undefined;

  async function pass(): Promise<Outcome | "disabled" | "standby"> {
    if (!visible() || shutdown.signal.aborted) return "disabled";
    if (await claim(redis, [lease], [holder, String(leaseMs)]) !== 1) return "standby";
    return run(shutdown.signal);
  }

  return {
    tick() {
      active ??= pass().finally(() => { active = undefined; });
      return active;
    },
    stop() {
      shutdown.abort();
      stopping ??= (async () => {
        await active?.catch(() => {});
        await settled?.();
        await release(redis, [lease], [holder]);
      })();
      return stopping;
    },
  };
}
