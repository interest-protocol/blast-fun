import { randomUUID } from "node:crypto";
import { z } from "zod";

import { configuredRedis, redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";

/** What every backend process shares about SocialData: the breaker, the display lease, the day's count and the X profiles. */
export type SocialDataStore = Readonly<{
  get(keys: readonly string[]): Promise<readonly (string | null)[]>;
  set(entries: readonly (readonly [key: string, value: string])[], ttlMs: number): Promise<void>;
  /** Holds the later of `untilMs` and the time already there, so a short wait never cuts a longer one. */
  extend(key: string, untilMs: number, ttlMs: number): Promise<void>;
  remove(keys: readonly string[]): Promise<void>;
  /** Adds to a counter that lives `ttlMs` from its first use, and returns the new total. */
  add(key: string, amount: number, ttlMs: number): Promise<number>;
  /** Takes `amount` off a counter if at least `floor` is left after it, and says whether it did. */
  spend(key: string, amount: number, floor: number): Promise<boolean>;
  /** Takes `key` for at most `ttlMs`, or null when another process holds it. The answer gives it back. */
  lease(key: string, ttlMs: number): Promise<(() => Promise<void>) | null>;
}>;

const SET_ALL = redisScript("for i = 1, #KEYS do redis.call('SET', KEYS[i], ARGV[i + 1], 'PX', ARGV[1]) end return #KEYS");
const EXTEND = redisScript("if (tonumber(redis.call('GET', KEYS[1]) or '0') or 0) >= tonumber(ARGV[1]) then return 0 end redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2]) return 1");
const ADD = redisScript("local total = redis.call('INCRBY', KEYS[1], ARGV[1]) if redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end return total");
const SPEND = redisScript("if (tonumber(redis.call('GET', KEYS[1]) or '0') or 0) - tonumber(ARGV[1]) < tonumber(ARGV[2]) then return 0 end redis.call('DECRBY', KEYS[1], ARGV[1]) return 1");
const RELEASE = redisScript("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0");

export function redisSocialDataStore(redis: RedisCommands, namespace: string): SocialDataStore {
  // One hash slot, so a script may touch several keys.
  const keyOf = (key: string) => `${namespace}:{social-data}:v1:${key}`;
  return {
    async get(keys) {
      if (keys.length === 0) return [];
      return z.array(z.string().nullable()).length(keys.length).parse(await redis.execute(["MGET", ...keys.map(keyOf)]));
    },
    async set(entries, ttlMs) {
      if (entries.length === 0) return;
      await SET_ALL(redis, entries.map(([key]) => keyOf(key)), [String(ttlMs), ...entries.map(([, value]) => value)]);
    },
    async extend(key, untilMs, ttlMs) { await EXTEND(redis, [keyOf(key)], [String(untilMs), String(ttlMs)]); },
    async remove(keys) {
      if (keys.length > 0) await redis.execute(["DEL", ...keys.map(keyOf)]);
    },
    async add(key, amount, ttlMs) {
      return z.number().int().parse(await ADD(redis, [keyOf(key)], [String(amount), String(ttlMs)]));
    },
    spend: async (key, amount, floor) => await SPEND(redis, [keyOf(key)], [String(amount), String(floor)]) === 1,
    async lease(key, ttlMs) {
      const token = randomUUID();
      if (await redis.execute(["SET", keyOf(key), token, "NX", "PX", String(ttlMs)]) !== "OK") return null;
      return async () => { await RELEASE(redis, [keyOf(key)], [token]); };
    },
  };
}

/** The same store inside one process: local runs, tests, and the breaker's fallback while Redis is away. */
export function memorySocialDataStore(now: () => number = Date.now, maxEntries = 50_000): SocialDataStore {
  const entries = new Map<string, { value: string; untilMs: number }>();
  const read = (key: string) => {
    const entry = entries.get(key);
    if (entry && entry.untilMs <= now()) entries.delete(key);
    return entries.get(key) ?? null;
  };
  const write = (key: string, value: string, untilMs: number) => {
    entries.delete(key);
    entries.set(key, { value, untilMs });
    if (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
  };
  return {
    get: async (keys) => keys.map((key) => read(key)?.value ?? null),
    async set(values, ttlMs) { for (const [key, value] of values) write(key, value, now() + ttlMs); },
    async extend(key, untilMs, ttlMs) { if (Number(read(key)?.value ?? 0) < untilMs) write(key, String(untilMs), now() + ttlMs); },
    async remove(keys) { for (const key of keys) entries.delete(key); },
    async add(key, amount, ttlMs) {
      const held = read(key);
      const total = Number(held?.value ?? 0) + amount;
      write(key, String(total), held?.untilMs ?? now() + ttlMs);
      return total;
    },
    async spend(key, amount, floor) {
      const held = read(key);
      const left = Number(held?.value ?? 0) - amount;
      if (!held || left < floor) return false;
      write(key, String(left), held.untilMs);
      return true;
    },
    async lease(key, ttlMs) {
      if (read(key)) return null;
      const token = randomUUID();
      write(key, token, now() + ttlMs);
      return async () => { if (read(key)?.value === token) entries.delete(key); };
    },
  };
}

/**
 * The fleet's store in the cache Redis, or null without one (a local run): each process then keeps its own.
 * Its namespace names the environment only, so a new contract or read replica does not reopen the account's breaker.
 */
export function configuredSocialDataStore(): SocialDataStore | null {
  const redis = configuredRedis("cache");
  return redis ? redisSocialDataStore(redis, runtimeConfig().quotaNamespace) : null;
}
