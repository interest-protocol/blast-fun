import { z } from "zod";
import { createHash, createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";

import { recordMetric } from "./metrics.ts";
import { RedisNotReady, redisScript, type RedisCommands } from "./redis.ts";

const MAX_VALUE_BYTES = 512 * 1_024;
const LOCAL_MAX_BYTES = 4 * 1_024 * 1_024;
const LOCAL_MAX_ENTRIES = 128;
const LOCAL_TTL_MS = 250;
const unlock = redisScript("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0");
// A key's answers all live equally long from their read, so the one that expires first was read first: it never replaces the
// other, however late its command arrives. The signed expiry is at the end of the record (`seal`), so its tail is enough.
const isNewer = `local function newer(key, expires)
  local held = string.match(redis.call('GETRANGE', key, -120, -1), '"expiresAt":(%d+),"mac":"%x+"}$')
  return not held or tonumber(held) < tonumber(expires)
end `;
const storeScript = redisScript(`${isNewer}if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end if newer(KEYS[2], ARGV[4]) then redis.call('SET', KEYS[2], ARGV[2], 'PX', ARGV[3]) end redis.call('DEL', KEYS[1]) return 1`);
const putScript = redisScript(`${isNewer}if not newer(KEYS[1], ARGV[3]) then return 0 end redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2]) return 1`);

function recordReadFailure(error: unknown): void {
  if (!(error instanceof RedisNotReady)) recordMetric("public_read.cache", { outcome: "unavailable" });
  else if (Math.random() < 0.02) recordMetric("public_read.cache", { outcome: "warming", sampleRate: 0.02 });
}

function recordHit(tier: "local" | "redis"): void {
  // This is a sampled signal, not an exact request counter. Keep failures intact.
  if (Math.random() < 0.02) recordMetric("public_read.cache", { outcome: "hit", tier, sampleRate: 0.02 });
}

/** Already verified public JSON only; never extends the signed expiry. */
function verifiedPayloads() {
  const entries = new Map<string, { payload: string; expiresAt: number; until: number; bytes: number }>();
  let bytes = 0;
  function remove(key: string) {
    bytes -= entries.get(key)?.bytes ?? 0;
    entries.delete(key);
  }
  return {
    get(key: string): string | null {
      const entry = entries.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= Date.now() || entry.until <= performance.now()) {
        remove(key);
        return null;
      }
      return entry.payload;
    },
    set(key: string, payload: string, expiresAt: number) {
      // UTF-16 string storage, including keys; entry count bounds object overhead.
      const size = (key.length + payload.length) * 2;
      if (size > LOCAL_MAX_BYTES) return;
      remove(key);
      entries.set(key, { payload, expiresAt, until: performance.now() + LOCAL_TTL_MS, bytes: size });
      bytes += size;
      while (entries.size > LOCAL_MAX_ENTRIES || bytes > LOCAL_MAX_BYTES) remove(entries.keys().next().value!);
    },
  };
}

/**
 * `waitMs` bounds how long a miss waits for another process's load of the key
 * before running its own; set it above the source's usual load time. A function
 * answers by key, undefined for the default second. With
 * `expireFromReadStart`, an answer expires `ttlMs` after its source read
 * began rather than after it was stored, so no reader gets one older than
 * `ttlMs`; a read slower than `ttlMs` is then not shared.
 */
export type PublicReadCacheOptions = Readonly<{
  waitMs?: number | ((key: string) => number | undefined);
  expireFromReadStart?: boolean;
  /** Only immutable, content-addressed snapshots under this prefix may outlive the ten-second freshness limit. */
  snapshotPrefix?: string;
}>;

/** Public JSON only. Authorization, quotas and feature gates run before calling this. */
export function createPublicReadCache(redis: RedisCommands, namespace: string, signingKey: string, options: PublicReadCacheOptions = {}) {
  const { waitMs } = options;
  const waitFor = (inputKey: string) => (typeof waitMs === "function" ? waitMs(inputKey) : waitMs) ?? 1_000;
  if (!z.string().min(32).safeParse(signingKey).success) throw new Error("Public cache signing requires at least 32 characters.");
  const macKey = createHmac("sha256", signingKey).update("blast.public-cache").digest();
  const signature = (key: string, payload: string, expiresAt: number) => createHmac("sha256", macKey)
    .update("blast.public-cache.v2\0").update(key).update("\0").update(String(expiresAt)).update("\0").update(payload).digest();
  const pending = new Map<string, Promise<unknown>>();
  const local = verifiedPayloads();

  async function cached<T>(key: string): Promise<{ data: T } | null> {
    const payload = local.get(key);
    if (payload !== null) {
      recordHit("local");
      // Serialized retention excludes earlier consumer mutations. Concurrent
      // coalesced reads still share a result and must treat it as read-only.
      return { data: JSON.parse(payload) as T };
    }
    const value = await redis.execute(["GET", key]);
    const encoded = z.string().refine((value) => Buffer.byteLength(value) <= MAX_VALUE_BYTES).safeParse(value);
    if (!encoded.success) return null;
    try {
      const parsed = z.object({
        version: z.literal(2), payload: z.string(),
        expiresAt: z.number().int().refine((value) => value > Date.now()),
        mac: z.string().regex(/^[0-9a-f]{64}$/),
      }).safeParse(JSON.parse(encoded.data));
      if (!parsed.success) return null;
      const envelope = parsed.data;
      if (!timingSafeEqual(signature(key, envelope.payload, envelope.expiresAt), Buffer.from(envelope.mac, "hex"))) return null;
      const data = JSON.parse(envelope.payload) as T;
      local.set(key, envelope.payload, envelope.expiresAt);
      recordHit("redis");
      return { data };
    } catch {
      return null;
    }
  }

  /** The signed record to store, or null for one already expired or too large. */
  function seal(key: string, value: unknown, expiresAt: number): { encoded: string; remainingMs: number; expiresAt: number } | null {
    const payload = JSON.stringify(value);
    const remainingMs = expiresAt - Date.now();
    if (remainingMs <= 0) {
      recordMetric("public_read.cache", { outcome: "expired_before_store" });
      return null;
    }
    // The expiry and its signature stay last: `isNewer` reads them there.
    const encoded = JSON.stringify({ version: 2, payload, expiresAt, mac: signature(key, payload, expiresAt).toString("hex") });
    if (Buffer.byteLength(encoded) > MAX_VALUE_BYTES) {
      recordMetric("public_read.cache", { outcome: "too_large" });
      return null;
    }
    return { encoded, remainingMs, expiresAt };
  }

  async function store<T>(key: string, lock: string, token: string, result: T, readAt: number, ttlMs: number, valueReadAt?: (value: T) => number): Promise<boolean> {
    try {
      const entry = seal(key, result, Math.min(options.expireFromReadStart ? readAt : Date.now(), valueReadAt?.(result) ?? Infinity) + ttlMs);
      if (!entry) return false;
      const stored = await storeScript(redis, [lock, key], [token, entry.encoded, String(entry.remainingMs), String(entry.expiresAt)]) === 1;
      if (!stored) recordMetric("public_read.cache", { outcome: "stale_write_refused" });
      return stored;
    } catch {
      // Serialization or cache failure must never replace a successful source result.
      recordMetric("public_read.cache", { outcome: "write_skipped" });
      return false;
    }
  }

  /** Cross-instance miss coalescing never waits indefinitely for a stuck writer. */
  async function waitForWriter<T>(key: string, lock: string, token: string, forMs: number) {
    const until = performance.now() + forMs;
    let pauseMs = 50;
    while (performance.now() < until) {
      await setTimeout(Math.min(pauseMs, Math.max(0, until - performance.now())));
      pauseMs = Math.min(250, pauseMs * 2);
      const hit = await cached<T>(key);
      if (hit) return { hit, ownsLock: false };
      if (performance.now() >= until) break;
      // Errors/nulls are not retained. A released lease allows a fresh source
      // read without spending the whole wait budget; held leases remain fenced.
      if (await redis.execute(["SET", lock, token, "NX", "PX", "10000"]) === "OK") {
        return { hit: null, ownsLock: true };
      }
    }
    return { hit: null, ownsLock: false };
  }

  const entryKey = (inputKey: string) => `${namespace}:public:v2:{${createHash("sha256").update(inputKey).digest("hex")}}`;

  function maxTtlMs(inputKey: string): number {
    return options.snapshotPrefix && inputKey.startsWith(options.snapshotPrefix) ? 300_000 : 10_000;
  }

  async function read<T>(inputKey: string, load: () => Promise<T>, ttlMs: number, valueReadAt?: (value: T) => number): Promise<T> {
    if (ttlMs === 0) return load();
    const maxMs = maxTtlMs(inputKey);
    if (!z.number().int().min(1).max(maxMs).safeParse(ttlMs).success) {
      throw new TypeError(`Public cache TTL must be at most ${maxMs} ms.`);
    }
    const key = entryKey(inputKey);
    const lock = `${key}:loading`;
    const token = randomUUID();
    let ownsLock = false;
    try {
      const hit = await cached<T>(key);
      if (hit) {
        return hit.data;
      }
      // Cover the bounded replica query and subsequent infra fetch (at most 7s). Waiters
      // still fall back after their own wait, independently of this writer lease.
      ownsLock = await redis.execute(["SET", lock, token, "NX", "PX", "10000"]) === "OK";
      if (!ownsLock) {
        const waited = await waitForWriter<T>(key, lock, token, waitFor(inputKey));
        ownsLock = waited.ownsLock;
        if (waited.hit) return waited.hit.data;
      }
    } catch (error) {
      recordReadFailure(error);
    }

    try {
      // Another writer can publish after our miss but before we acquire its lease.
      const published = ownsLock ? await cached<T>(key).catch((error: unknown) => {
        recordReadFailure(error);
        return null;
      }) : null;
      if (published) return published.data;
      const readAt = Date.now();
      const result = await load();
      // Null commonly means not found. Never retain errors or negative lookups.
      if (ownsLock && result !== null && result !== undefined) {
        ownsLock = !await store(key, lock, token, result, readAt, ttlMs, valueReadAt);
      }
      return result;
    } finally {
      if (ownsLock) {
        try { await unlock(redis, [lock], [token]); } catch { /* TTL releases it. */ }
      }
    }
  }

  // A composed answer can carry an older source read time, which caps its signed expiry.
  function publicRead<T>(key: string, load: () => Promise<T>, ttlMs: number, valueReadAt?: (value: T) => number): Promise<T> {
    const hit = pending.get(key);
    if (hit) return hit as Promise<T>;
    const promise = read(key, load, ttlMs, valueReadAt);
    pending.set(key, promise);
    const clear = () => { if (pending.get(key) === promise) pending.delete(key); };
    void promise.then(clear, clear);
    if (pending.size > 500) pending.delete(pending.keys().next().value!);
    return promise;
  }
  /**
   * Store an answer its caller read anyway, such as a scheduled reader's, for whoever asks next. It takes no writer
   * lease, never replaces a newer answer and never fails its caller. The answer expires `ttlMs` after `readAt`, when its source read began.
   */
  async function put<T>(inputKey: string, value: T, ttlMs: number, readAt: number): Promise<void> {
    if (!z.number().int().min(1).max(maxTtlMs(inputKey)).safeParse(ttlMs).success) throw new TypeError(`Public cache TTL must be at most ${maxTtlMs(inputKey)} ms.`);
    try {
      const key = entryKey(inputKey);
      const entry = seal(key, value, readAt + ttlMs);
      if (entry) await putScript(redis, [key], [entry.encoded, String(entry.remainingMs), String(entry.expiresAt)]);
    } catch {
      recordMetric("public_read.cache", { outcome: "write_skipped" });
    }
  }
  /** What is stored now, or null. It takes no writer lease, so it never holds up whoever fills the cache. */
  async function peek<T>(inputKey: string): Promise<T | null> {
    return (await cached<T>(entryKey(inputKey)).catch(() => null))?.data ?? null;
  }
  return Object.assign(publicRead, { peek, put });
}
