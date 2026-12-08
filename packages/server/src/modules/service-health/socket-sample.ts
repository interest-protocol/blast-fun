import { randomUUID } from "node:crypto";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import {
  HEALTH_SOCKET_MAX_BYTES,
  healthSocketRemainingMs,
  serviceHealthSchema,
  type ServiceHealth,
} from "@blast/core/modules/service-health/contracts.ts";

// The 15 s browser lease covers 6 s of cadence, up to 1 s to retry the lease,
// 3 s for the probe, 1 s for Redis sampling, and 1 s of allowable probe reuse.
const SAMPLE_EVERY_MS = 6_000;
const sampleKey = (namespace: string) => `${namespace}:service-health:socket`;

const publish = redisScript(`
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
local previous = redis.call('GET', KEYS[2])
if previous then
  local parsed, sample = pcall(cjson.decode, previous)
  if parsed and type(sample) == 'table' and type(sample.checkedAt) == 'number' and
      sample.checkedAt >= tonumber(ARGV[2]) then return 0 end
end
redis.call('SET', KEYS[2], ARGV[3], 'PX', ARGV[4])
return 1
`);

/** Competing API replicas share the probe cadence. A late writer cannot publish after its turn. */
export async function publishSocketHealth({ redis, namespace, read, now = Date.now }: Readonly<{
  redis: RedisCommands;
  namespace: string;
  read: () => Promise<ServiceHealth>;
  now?: () => number;
}>): Promise<void> {
  const key = sampleKey(namespace);
  const lease = `${key}:probe`;
  const token = randomUUID();
  if (await redis.execute(["SET", lease, token, "NX", "PX", String(SAMPLE_EVERY_MS)]) !== "OK") return;
  const sample = serviceHealthSchema.parse(await read());
  const ttl = healthSocketRemainingMs(sample.checkedAt, now());
  if (ttl > 0) await publish(redis, [lease, key], [token, String(sample.checkedAt), JSON.stringify(sample), String(ttl)]);
}

/** One bounded Redis read per hints process. The hints role never probes the market reader or Sui. */
export type SocketHealthFeed = ReturnType<typeof socketHealthFeed>;

export function socketHealthFeed(redis: RedisCommands, namespace: string, now = Date.now) {
  type Listener = (bytes: Uint8Array) => void;
  const listeners = new Set<Listener>();
  let frame: { checkedAt: number; bytes: Uint8Array } | undefined;
  let latest = -1;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const encoder = new TextEncoder();
  async function poll() {
    try {
      const json = await redis.execute(["GETRANGE", sampleKey(namespace), "0", String(HEALTH_SOCKET_MAX_BYTES)]);
      if (stopped) return;
      if (typeof json !== "string" || !json || Buffer.byteLength(json) > HEALTH_SOCKET_MAX_BYTES) {
        frame = undefined;
        return;
      }
      const sample = serviceHealthSchema.parse(JSON.parse(json));
      if (sample.checkedAt <= latest || !healthSocketRemainingMs(sample.checkedAt, now())) return;
      latest = sample.checkedAt;
      frame = { checkedAt: sample.checkedAt, bytes: encoder.encode(`event: service_health\ndata: ${JSON.stringify(sample)}\n\n`) };
      for (const listener of listeners) listener(frame.bytes);
    } catch {
      frame = undefined;
    } finally {
      if (!stopped) timer = setTimeout(() => void poll(), 1_000).unref();
    }
  }
  void poll();
  return {
    subscribe(listener: Listener) {
      if (stopped || listeners.has(listener)) return;
      listeners.add(listener);
      if (frame && healthSocketRemainingMs(frame.checkedAt, now()) > 0) listener(frame.bytes);
    },
    unsubscribe(listener: Listener) {
      listeners.delete(listener);
    },
    stop() {
      stopped = true;
      frame = undefined;
      listeners.clear();
      clearTimeout(timer);
    },
  };
}
