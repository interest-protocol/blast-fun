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
// Separate from the existing 1h and 24h stream. The latter remains the
// revision domain read by today's clients, including on reconnect.
export const filteredRankKey = (namespace: string) => homeRankSnapshotKey(namespace, "24h") + ":hide-zero:v1";
export const devTrendingSeedKey = (namespace: string, recentVolume = false, hideZeroTrades = false) =>
  (hideZeroTrades ? filteredRankKey(namespace) : homeRankSnapshotKey(namespace, HOME_TRENDING_SEED_QUERY.window))
    + (recentVolume ? ":dev-seed:v2" : ":dev-seed:v1");

const claim = redisScript(`
local holder = redis.call('GET', KEYS[1])
if holder and holder ~= ARGV[1] then return false end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
local revision = redis.call('HGET', KEYS[2], 'revision') or '0'
if ARGV[3] == '24h' then
  return {revision, redis.call('HGET', KEYS[2], 'filtered_revision') or '0'}
end
return revision
`);

// The lease, revision and source floors survive API restarts in the same durable store.
// Unchanged display data still advances the source floors after a quiet checkpoint.
const publish = redisScript(`
-- Both cuts share one writer, source floors and pair of Redis round trips.
-- Only changed frames consume a revision, independently in each domain.
local function seeds(plain, rich, body, enriched)
  if not body or body == '' then return end
  redis.call('SET', plain, body, 'PX', ARGV[12])
  if enriched == '' then redis.call('DEL', rich) else redis.call('SET', rich, enriched, 'PX', ARGV[12]) end
end
local function publish_copies()
  seeds(KEYS[4], KEYS[5], ARGV[11], ARGV[13])
  if not KEYS[6] then return false end
  seeds(KEYS[7], KEYS[8], ARGV[18], ARGV[19])
  if redis.call('HGET', KEYS[2], 'filtered_digest') == ARGV[16] and redis.call('PEXPIRE', KEYS[6], ARGV[10]) == 1 then
    return false
  end
  redis.call('HINCRBY', KEYS[2], 'filtered_revision', 1)
  redis.call('HSET', KEYS[2], 'filtered_digest', ARGV[16])
  redis.call('SET', KEYS[6], ARGV[17], 'PX', ARGV[10])
  return true
end
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'lost_lease' end
local previous = redis.call('HMGET', KEYS[2], 'revision', 'clock', 'dex', 'market', 'presale', 'digest')
if (previous[1] or '0') ~= ARGV[2] then return 'lost_lease' end
if KEYS[6] then
  if (redis.call('HGET', KEYS[2], 'filtered_revision') or '0') ~= ARGV[14] then return 'lost_lease' end
  if string.format('%.0f', tonumber(ARGV[14]) + 1) ~= ARGV[15] then return redis.error_reply('ERR invalid filtered revision') end
end
for i = 2, 5 do
  if previous[i] and tonumber(previous[i]) > tonumber(ARGV[i + 2]) then return 'regressed' end
end
if previous[6] == ARGV[8] and redis.call('PEXPIRE', KEYS[3], ARGV[10]) == 1 then
  if previous[2] ~= ARGV[4] or previous[3] ~= ARGV[5] or previous[4] ~= ARGV[6] or previous[5] ~= ARGV[7] then
    redis.call('HSET', KEYS[2], 'clock', ARGV[4], 'dex', ARGV[5], 'market', ARGV[6], 'presale', ARGV[7])
  end
  return publish_copies() and 'published' or 'unchanged'
end
-- Encode and size-check the prospective revision before entering Redis. Confirm it
-- against the same durable counter before assigning it and replacing the frame.
if string.format('%.0f', tonumber(ARGV[2]) + 1) ~= ARGV[3] then return redis.error_reply('ERR invalid revision') end
redis.call('HINCRBY', KEYS[2], 'revision', 1)
redis.call('SET', KEYS[3], ARGV[9], 'PX', ARGV[10])
redis.call('HSET', KEYS[2], 'clock', ARGV[4], 'dex', ARGV[5], 'market', ARGV[6], 'presale', ARGV[7], 'digest', ARGV[8])
publish_copies()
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

function validateRankSources(
  window: HomeRankWindow,
  candidate: HomeRankSource["snapshot"],
  filteredSnapshot: HomeRankSource["filteredSnapshot"],
) {
  if (candidate.kind !== homeRankKind(window)) throw new Error("Unexpected Home rank window.");
  if (filteredSnapshot && (window !== "24h" || filteredSnapshot.kind !== candidate.kind
    || filteredSnapshot.clock_ms !== candidate.clock_ms || filteredSnapshot.dex_clock_ms !== candidate.dex_clock_ms
    || filteredSnapshot.market_checkpoint !== candidate.market_checkpoint || filteredSnapshot.presale_checkpoint !== candidate.presale_checkpoint)) {
    throw new Error("Mismatched filtered rank source.");
  }
}

function encodeRank(candidate: HomeRankSource["snapshot"], previous: unknown) {
  if (typeof previous !== "string" || !/^(0|[1-9][0-9]*)$/.test(previous)) throw new Error("Invalid rank revision.");
  const revision = Number(previous) + 1;
  if (!Number.isSafeInteger(revision)) throw new RangeError("Rank revision exhausted.");
  const snapshot = { ...candidate, revision };
  const wire = encodeHomeRankSnapshot(snapshot);
  const displayedRows = snapshot.rows.map((row) => {
    const recent = row.volume_5m;
    if (!recent) return row;
    return { ...row, volume_5m: [recent.usd, recent.usd_complete,
      Number(recent.usd) > 0 ? Math.floor(recent.as_of_ms / RECENT_VOLUME_REFRESH_MS) : null] };
  });
  const digest = createHash("sha256").update(JSON.stringify([snapshot.total, displayedRows])).digest("hex");
  return { previous, revision, digest, wire };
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
    const revisions = await claim(redis, [lease, state], [holder, String(LEASE_MS), window]);
    if (revisions === null) return "standby";
    const [previous, filteredPrevious] = Array.isArray(revisions) ? revisions : [revisions];
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(READ_BUDGET_MS)]);
    signal.throwIfAborted();
    const readStarted = now();
    const { snapshot: candidate, asOf, recentVolume, trendingSeed, filteredSnapshot, filteredSeed } = await read(signal);
    signal.throwIfAborted();
    validateRankSources(window, candidate, filteredSnapshot);
    if (!visible()) return "disabled";
    // Home measures delay from the older of the presale and market commits.
    // Its public window clock advances even when only one pipeline is healthy.
    const observedAt = now();
    const elapsed = Math.max(0, observedAt - readStarted);
    const lag = Math.max(asOf.lag_ms + elapsed, observedAt - asOf.timestamp_ms);
    // A cached paid placement must expire even if subsequent rank or seed reads fail.
    const expiry = [...candidate.rows, ...(filteredSnapshot?.rows ?? [])]
      .reduce((end, row) => Math.min(end, row.promoted_until_ms ?? Infinity), Infinity);
    const fresh = Math.min(SOCIAL_FEED_DELAYED_LAG_MS - lag + 1, expiry - observedAt);
    const ttl = Math.min(FRESH_MS, fresh);
    if (!Number.isSafeInteger(ttl) || ttl <= 0) return "delayed";
    const rank = encodeRank(candidate, previous);
    const keys = [lease, state, key];
    const args = [
      holder, rank.previous, String(rank.revision), String(candidate.clock_ms), String(candidate.dex_clock_ms ?? -1),
      String(candidate.market_checkpoint), String(candidate.presale_checkpoint), rank.digest, rank.wire, String(ttl),
    ];
    if (window === HOME_TRENDING_SEED_QUERY.window && (trendingSeed || filteredSnapshot)) {
      const seeds = trendingSeed?.clock_ms === candidate.clock_ms ? encodeTrendingSeeds(trendingSeed, recentVolume) : null;
      keys.push(devTrendingSeedKey(namespace), devTrendingSeedKey(namespace, true));
      args.push(seeds?.legacy ?? "", String(Math.min(TRENDING_SEED_FRESH_MS, fresh)), seeds?.rich ?? "");
      if (filteredSnapshot) {
        const filtered = encodeRank(filteredSnapshot, filteredPrevious);
        const copies = filteredSeed?.clock_ms === candidate.clock_ms ? encodeTrendingSeeds(filteredSeed, recentVolume) : null;
        keys.push(filteredRankKey(namespace), devTrendingSeedKey(namespace, false, true), devTrendingSeedKey(namespace, true, true));
        args.push(filtered.previous, String(filtered.revision), filtered.digest, filtered.wire, copies?.legacy ?? "", copies?.rich ?? "");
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
