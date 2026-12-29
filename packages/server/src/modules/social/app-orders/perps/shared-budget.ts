import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import { configuredRedis, redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";

/** Redis owns the clock, so all processes count in the same window. A refused request isn't counted. */
const takeScript = redisScript(`
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local window = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then return 0 end
redis.call('ZADD', KEYS[1], now, ARGV[3])
redis.call('PEXPIRE', KEYS[1], window)
return 1
`);

export type Budget = Readonly<{ venue: string; most: number; windowMs: number }>;
/** Whether one more request may go. `late`: the store counts it, but its answer takes too long to wait for. `away`: it isn't counted. */
export type TakeTogether = () => Promise<boolean | "late" | "away">;
/** A slow store must not use up the time that a person waits for the venue. */
const ANSWER_MS = 50;

/** One count of a venue's requests for all processes, those of a release that is being replaced included. */
export function takeTogether(redis: RedisCommands, namespace: string, { venue, most, windowMs }: Budget): TakeTogether {
  const key = `${namespace}:venue-budget:{${venue}}`;
  return async () => {
    const waited = new AbortController();
    const counted = takeScript(redis, [key], [String(most), String(windowMs), randomUUID()]).then((reply) => reply === 1, () => "away" as const);
    const late = delay(ANSWER_MS, "late" as const, { signal: waited.signal, ref: false }).catch(() => "late" as const);
    const answer = await Promise.race([counted, late]);
    waited.abort();
    if (typeof answer === "string") observeMetric("app_perps.venue_budget", { venue, outcome: answer }, { sampleRate: 0.1 });
    return answer;
  };
}

/** Undefined without the public cache's store: each process then keeps to its own part. */
export function configuredTogether(budget: Budget): TakeTogether | undefined {
  const redis = configuredRedis("cache");
  const namespace = runtimeConfig().publicReadNamespaces?.social;
  return redis && namespace ? takeTogether(redis, namespace, budget) : undefined;
}
