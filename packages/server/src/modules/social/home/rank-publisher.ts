import { createHash, randomUUID } from "node:crypto";
import { SOCIAL_FEED_DELAYED_LAG_MS } from "@blast/core/modules/social/contracts/feed.ts";
import { DEV_HOME_BOARD_MAX_BYTES } from "@blast/core/modules/social/contracts/app-home.ts";
import { homeCoinsPageReadSchema } from "@blast/core/modules/social/contracts/home-read-schemas.ts";
import type { HomeRankSource } from "./discover-shadow.ts";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import {
  encodeHomeRankSnapshot, homeRankSnapshotKey,
} from "@blast/core/modules/social/contracts/home-rank.ts";

// A pass has six seconds to finish its replica transaction, leaving room for Redis I/O.
const LEASE_MS = 10_000;
const READ_BUDGET_MS = 6_000;
// A delivery can outlive one slow read and a lease handoff. Its revision and
// source floors stay durable when failed reads let the delivery itself expire.
const FRESH_MS = 15_000;
// Five seconds: a 24-hour ranking barely moves faster, and prices and trade cues arrive on their own stream (Jose, 2026-12-03).
// A snapshot expires when its data turns 60 s old, so while the source lags more than 55 s the key can lapse
// between passes and viewers fall back to HTTP reads; that brief gap is accepted over reading more often.
export const HOME_RANK_POLL_MS = 5_000;

const TRENDING_SEED_FRESH_MS = 30_000;
/** Trending's first page for Dev's own server (`dev-home-publisher.ts`), without and with each coin's five-minute volume. */
export const devTrendingSeedKey = (namespace: string, recentVolume = false) =>
  homeRankSnapshotKey(namespace) + (recentVolume ? ":dev-seed:v2" : ":dev-seed:v1");

const claim = redisScript(`
local holder = redis.call('GET', KEYS[1])
if holder and holder ~= ARGV[1] then return false end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return redis.call('HGET', KEYS[2], 'revision') or '0'
`);

// The lease, revision and source floors survive API restarts in the same durable store.
// Unchanged display data still advances the source floors after a quiet checkpoint.
const publish = redisScript(`
-- Dev's two seeds move together: a copy with volumes that does not fit is deleted,
-- so no reader is served an older cut than the plain seed.
local function publish_seeds()
  if not KEYS[4] then return end
  redis.call('SET', KEYS[4], ARGV[11], 'PX', ARGV[12])
  if ARGV[13] == '' then redis.call('DEL', KEYS[5]) else redis.call('SET', KEYS[5], ARGV[13], 'PX', ARGV[12]) end
end
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'lost_lease' end
local previous = redis.call('HMGET', KEYS[2], 'revision', 'clock', 'dex', 'market', 'presale', 'digest')
if (previous[1] or '0') ~= ARGV[2] then return 'lost_lease' end
for i = 2, 5 do
  if previous[i] and tonumber(previous[i]) > tonumber(ARGV[i + 2]) then return 'regressed' end
end
if previous[6] == ARGV[8] and redis.call('PEXPIRE', KEYS[3], ARGV[10]) == 1 then
  if previous[2] ~= ARGV[4] or previous[3] ~= ARGV[5] or previous[4] ~= ARGV[6] or previous[5] ~= ARGV[7] then
    redis.call('HSET', KEYS[2], 'clock', ARGV[4], 'dex', ARGV[5], 'market', ARGV[6], 'presale', ARGV[7])
  end
  publish_seeds()
  return 'unchanged'
end
-- Encode and size-check the prospective revision before entering Redis. Confirm it
-- against the same durable counter before assigning it and replacing the frame.
if string.format('%.0f', tonumber(ARGV[2]) + 1) ~= ARGV[3] then return redis.error_reply('ERR invalid revision') end
redis.call('HINCRBY', KEYS[2], 'revision', 1)
redis.call('SET', KEYS[3], ARGV[9], 'PX', ARGV[10])
redis.call('HSET', KEYS[2], 'clock', ARGV[4], 'dex', ARGV[5], 'market', ARGV[6], 'presale', ARGV[7], 'digest', ARGV[8])
publish_seeds()
return 'published'
`);

const release = redisScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`);

/** The page as Dev's seed keys hold it; `rich` is empty when the copy with volumes is too large, and null means neither fits. */
function encodeTrendingSeeds(page: NonNullable<HomeRankSource["trendingSeed"]>) {
  const parsed = homeCoinsPageReadSchema.safeParse(page);
  if (!parsed.success) return null;
  const rich = JSON.stringify(parsed.data);
  const plain = JSON.stringify({ ...parsed.data, coins: parsed.data.coins.map((coin) => ({ ...coin, volume_5m: undefined })) });
  if (Buffer.byteLength(plain) > DEV_HOME_BOARD_MAX_BYTES) return null;
  return { plain, rich: Buffer.byteLength(rich) <= DEV_HOME_BOARD_MAX_BYTES ? rich : "" };
}

export function createHomeRankPublisher(options: Readonly<{
  redis: RedisCommands;
  namespace: string;
  visible: () => boolean;
  read: (signal: AbortSignal) => Promise<HomeRankSource>;
  now?: () => number;
}>) {
  const { redis, namespace, visible, read, now = Date.now } = options;
  const key = homeRankSnapshotKey(namespace);
  const lease = key + ":lease";
  const state = key + ":state";
  const holder = randomUUID();
  const shutdown = new AbortController();
  let active: ReturnType<typeof run> | undefined;
  let stopping: Promise<void> | undefined;

  async function run() {
    if (!visible() || shutdown.signal.aborted) return "disabled";
    const previous = await claim(redis, [lease, state], [holder, String(LEASE_MS)]);
    if (previous === null) return "standby";
    if (typeof previous !== "string" || !/^(0|[1-9][0-9]*)$/.test(previous)) throw new Error("Invalid rank revision.");
    const revision = Number(previous) + 1;
    if (!Number.isSafeInteger(revision)) throw new RangeError("Rank revision exhausted.");
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(READ_BUDGET_MS)]);
    signal.throwIfAborted();
    const readStarted = now();
    const { snapshot: candidate, asOf, trendingSeed } = await read(signal);
    signal.throwIfAborted();
    if (!visible()) return "disabled";
    // Home measures delay from the older of the presale and market commits.
    // Its public window clock advances even when only one pipeline is healthy.
    const observedAt = now();
    const elapsed = Math.max(0, observedAt - readStarted);
    const lag = Math.max(asOf.lag_ms + elapsed, observedAt - asOf.timestamp_ms);
    const ttl = Math.min(FRESH_MS, SOCIAL_FEED_DELAYED_LAG_MS - lag + 1);
    if (!Number.isSafeInteger(ttl) || ttl <= 0) return "delayed";
    const snapshot = { ...candidate, revision };
    const wire = encodeHomeRankSnapshot(snapshot);
    const digest = createHash("sha256").update(JSON.stringify([snapshot.total, snapshot.rows])).digest("hex");
    const seeds = trendingSeed?.clock_ms === snapshot.clock_ms ? encodeTrendingSeeds(trendingSeed) : null;
    const seedKeys = seeds ? [devTrendingSeedKey(namespace), devTrendingSeedKey(namespace, true)] : [];
    const result = await publish(redis, [lease, state, key, ...seedKeys], [
      holder, previous, String(revision), String(snapshot.clock_ms), String(snapshot.dex_clock_ms ?? -1),
      String(snapshot.market_checkpoint), String(snapshot.presale_checkpoint), digest, wire, String(ttl),
      ...(seeds ? [seeds.plain, String(Math.min(TRENDING_SEED_FRESH_MS, SOCIAL_FEED_DELAYED_LAG_MS - lag + 1)), seeds.rich] : []),
    ]);
    if (result === "published" || result === "unchanged" || result === "lost_lease" || result === "regressed") return result;
    throw new Error("Invalid rank publication outcome.");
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
