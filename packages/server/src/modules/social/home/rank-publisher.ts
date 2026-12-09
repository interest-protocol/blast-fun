import { createHash, randomUUID } from "node:crypto";
import { SOCIAL_FEED_DELAYED_LAG_MS } from "@blast/core/modules/social/contracts/feed.ts";
import { DEV_HOME_BOARD_MAX_BYTES } from "@blast/core/modules/social/contracts/app-home.ts";
import { homeCoinsPageReadSchema } from "@blast/core/modules/social/contracts/home-read-schemas.ts";
import { homeRecentVolumeSchema } from "@blast/core/modules/social/contracts/home-schemas.ts";
import { HOME_TRENDING_SEED_QUERY } from "@blast/core/modules/social/contracts/home-trending-seed.ts";
import type { HomeRankSource } from "./discover-shadow.ts";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import {
  encodeHomeRankSnapshot, homeRankKind, homeRankSnapshotKey, type HomeRankWindow,
} from "@blast/core/modules/social/contracts/home-rank.ts";

// A pass has six seconds to finish its replica transaction, leaving room for Redis I/O.
const LEASE_MS = 10_000;
const READ_BUDGET_MS = 6_000;
// A delivery can outlive one slow read and a lease handoff. Its revision and
// source floors stay durable when failed reads let the delivery itself expire.
const FRESH_MS = 15_000;
const TRENDING_SEED_FRESH_MS = 30_000;
// Refresh a displayed positive without sending every checkpoint for an unchanged amount.
const RECENT_VOLUME_REFRESH_MS = 20_000;
export const HOME_RANK_POLL_MS = 2_000;
// v3/v4: the seed carries `trader_stats`; new keys keep a rolled-back reader from serving it to a strict old tab.
export const devTrendingSeedKey = (namespace: string, recentVolume = false) =>
  homeRankSnapshotKey(namespace, HOME_TRENDING_SEED_QUERY.window) + (recentVolume ? ":dev-seed:v4" : ":dev-seed:v3");

const claim = redisScript(`
local holder = redis.call('GET', KEYS[1])
if holder and holder ~= ARGV[1] then return false end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return redis.call('HGET', KEYS[2], 'revision') or '0'
`);

// The lease, revision and source floors survive API restarts in the same durable store.
// Unchanged display data still advances the source floors after a quiet checkpoint.
const publish = redisScript(`
-- The legacy seed and its enriched copy move together: an enriched copy that does not
-- fit is deleted, so no reader is served an older cut than the legacy seed.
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

function encodeTrendingSeeds(page: NonNullable<HomeRankSource["trendingSeed"]>, recentVolume: HomeRankSource["recentVolume"]) {
  const parsed = homeCoinsPageReadSchema.safeParse(page);
  if (!parsed.success) return null;
  const legacy = JSON.stringify(parsed.data);
  if (Buffer.byteLength(legacy) > DEV_HOME_BOARD_MAX_BYTES) return null;
  const coins = parsed.data.coins.map((coin) => {
    const volume = recentVolume?.get(coin.presale_id ?? coin.coin_type);
    if (volume === undefined) return coin;
    const checked = homeRecentVolumeSchema.safeParse(volume);
    return checked.success ? { ...coin, volume_5m: checked.data } : coin;
  });
  const rich = JSON.stringify({ ...parsed.data, coins });
  return { legacy, rich: Buffer.byteLength(rich) <= DEV_HOME_BOARD_MAX_BYTES ? rich : null };
}

export function createHomeRankPublisher(options: Readonly<{
  redis: RedisCommands;
  namespace: string;
  visible: () => boolean;
  read: (signal: AbortSignal) => Promise<HomeRankSource>;
  window?: HomeRankWindow;
  now?: () => number;
}>) {
  const { redis, namespace, visible, read, window = "1h", now = Date.now } = options;
  const key = homeRankSnapshotKey(namespace, window);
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
    const { snapshot: candidate, asOf, recentVolume, trendingSeed } = await read(signal);
    signal.throwIfAborted();
    if (candidate.kind !== homeRankKind(window)) throw new Error("Unexpected Home rank window.");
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
    const displayedRows = snapshot.rows.map((row) => {
      const recent = row.volume_5m;
      if (!recent) return row;
      return { ...row, volume_5m: [recent.usd, recent.usd_complete,
        Number(recent.usd) > 0 ? Math.floor(recent.as_of_ms / RECENT_VOLUME_REFRESH_MS) : null] };
    });
    const digest = createHash("sha256").update(JSON.stringify([snapshot.total, displayedRows])).digest("hex");
    const keys = [lease, state, key];
    const args = [
      holder, previous, String(revision), String(snapshot.clock_ms), String(snapshot.dex_clock_ms ?? -1),
      String(snapshot.market_checkpoint), String(snapshot.presale_checkpoint), digest, wire, String(ttl),
    ];
    if (trendingSeed && window === HOME_TRENDING_SEED_QUERY.window && trendingSeed.clock_ms === snapshot.clock_ms) {
      const seeds = encodeTrendingSeeds(trendingSeed, recentVolume);
      if (seeds) {
        keys.push(devTrendingSeedKey(namespace), devTrendingSeedKey(namespace, true));
        args.push(seeds.legacy, String(Math.min(TRENDING_SEED_FRESH_MS, SOCIAL_FEED_DELAYED_LAG_MS - lag + 1)), seeds.rich ?? "");
      }
    }
    const result = await publish(redis, keys, args);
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
