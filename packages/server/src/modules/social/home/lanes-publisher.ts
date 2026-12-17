import { createHash, randomUUID } from "node:crypto";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import { APP_HOME_LAUNCHES_WINDOW, DEV_HOME_BOARD_MAX_BYTES, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { SOCIAL_FEED_DELAYED_LAG_MS } from "@blast/core/modules/social/contracts/feed.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import {
  HOME_LANES_FRESH_MS, HOME_LANES_PUBLISH_MS, HOME_LANES_SNAPSHOT_MAX_BYTES, homeLanesOf, homeLanesSnapshotKey, homeLanesSnapshotSchema, homeLanesStateKey,
} from "@blast/core/modules/social/contracts/home-lanes.ts";

// The cached Launches read must finish inside the lease.
const LEASE_MS = 3 * HOME_LANES_PUBLISH_MS;
const READ_BUDGET_MS = 2 * HOME_LANES_PUBLISH_MS;
export const devHomeBoardKey = (namespace: string) => homeLanesSnapshotKey(namespace) + ":dev-board:v1";

const claim = redisScript(`
local holder = redis.call('GET', KEYS[1])
if holder and holder ~= ARGV[1] then return false end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return redis.call('HGET', KEYS[2], 'revision') or '0'
`);

// Quiet lanes can renew their TTL only with a fresh, non-regressing source read.
const publish = redisScript(`
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'lost_lease' end
local previous = redis.call('HMGET', KEYS[2], 'revision', 'digest', 'checkpoint', 'clock')
if (previous[1] or '0') ~= ARGV[2] then return 'lost_lease' end
if previous[3] and tonumber(previous[3]) > tonumber(ARGV[7]) then return 'regressed' end
if previous[4] and tonumber(previous[4]) > tonumber(ARGV[8]) then return 'regressed' end
redis.call('HSET', KEYS[2], 'checkpoint', ARGV[7], 'clock', ARGV[8])
if KEYS[4] then redis.call('SET', KEYS[4], ARGV[9], 'PX', ARGV[6]) end
if previous[2] == ARGV[4] and redis.call('PEXPIRE', KEYS[3], ARGV[6]) == 1 then return 'unchanged' end
redis.call('HSET', KEYS[2], 'revision', ARGV[3], 'digest', ARGV[4])
redis.call('SET', KEYS[3], ARGV[5], 'PX', ARGV[6])
return 'published'
`);

const release = redisScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`);

function untilAborted<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T> {
  // Checked before the work starts: a read begun after `stop` would have no one to hear it fail.
  signal.throwIfAborted();
  const work = start();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/**
 * The app Home's lanes for every hints process: one API process at a time (a Redis lease) reads the
 * Launches window (the route's own cached read) and stores the lanes under
 * `homeLanesSnapshotKey`. Hints processes poll it (`HomeLaneFeed`).
 */
export function createHomeLanesPublisher(options: Readonly<{
  redis: RedisCommands;
  namespace: string;
  visible: () => boolean;
  read: (window: HomeWindow) => Promise<AppHome>;
  publishDevBoard?: boolean;
  now?: () => number;
}>) {
  const { redis, namespace, visible, read, publishDevBoard, now = Date.now } = options;
  const key = homeLanesSnapshotKey(namespace);
  const lease = key + ":lease";
  const state = homeLanesStateKey(namespace);
  const holder = randomUUID();
  const shutdown = new AbortController();
  let active: ReturnType<typeof run> | undefined;
  let stopping: Promise<void> | undefined;

  async function run() {
    if (!visible() || shutdown.signal.aborted) return "disabled";
    const previous = await claim(redis, [lease, state], [holder, String(LEASE_MS)]);
    if (previous === null) return "standby";
    if (typeof previous !== "string" || !/^(0|[1-9][0-9]*)$/.test(previous)) throw new Error("Invalid lanes revision.");
    const revision = Number(previous) + 1;
    if (!Number.isSafeInteger(revision)) throw new RangeError("Lanes revision exhausted.");
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(READ_BUDGET_MS)]);
    // A hung read gives up at the budget (or at stop), so `tick` and `stop` never wait on it. The read is
    // the route's cached one, shared in flight with visitors, so it takes no signal (aborting it would fail
    // their requests); each of its queries ends at the replica pool's statement timeout
    // (`DATABASE_STATEMENT_TIMEOUT_MS`, 8 s by default), well inside the budget.
    const launches = await untilAborted(() => read(APP_HOME_LAUNCHES_WINDOW), signal);
    if (!visible()) return "disabled";
    // A cached HTTP 200 can outlive the committed cut it describes.
    const lag = Math.max(launches.as_of.lag_ms, now() - launches.as_of.timestamp_ms);
    const ttl = Math.min(HOME_LANES_FRESH_MS, SOCIAL_FEED_DELAYED_LAG_MS - lag + 1);
    if (!Number.isSafeInteger(ttl) || ttl <= 0) return "delayed";
    const clockMs = launches.clock_ms;
    const lanes = homeLanesOf({ [APP_HOME_LAUNCHES_WINDOW]: launches }, clockMs);
    // Validate what crosses to the hints processes: they refuse anything else.
    const snapshot = homeLanesSnapshotSchema.parse({ kind: "home_lanes", revision, clock_ms: clockMs, lanes });
    const wire = JSON.stringify(snapshot);
    if (Buffer.byteLength(wire) > HOME_LANES_SNAPSHOT_MAX_BYTES) throw new RangeError("Home lanes exceed their bound.");
    // An unpriced coin's `t` is this pass's clock and stays out, so a quiet board is unchanged (its key's
    // life is renewed). A real price time stays in: a newer observation of the same figures must reach the
    // hints processes, whose merge lets a later-priced read correct what the stream left (`withRead`).
    // The clock's minute is in too: a launch the relay added from discovery retires only when a body read
    // after its birth leaves it out (`#keepLaunches`), so even a quiet board reaches the relays once a minute.
    const epoch = Math.floor(clockMs / HOME_LANES_FRESH_MS);
    const digest = createHash("sha256").update(JSON.stringify({ lanes, epoch }, (name, value: unknown) => name === "t" && value === clockMs ? undefined : value)).digest("hex");
    const keys = [lease, state, key];
    const args = [
      holder, previous, String(revision), digest, wire, String(ttl), String(launches.as_of.checkpoint), String(clockMs),
    ];
    if (publishDevBoard) {
      const validated = appHomeSchema.safeParse(launches);
      const board = validated.success ? JSON.stringify(validated.data) : "";
      if (board && Buffer.byteLength(board) <= DEV_HOME_BOARD_MAX_BYTES) {
        keys.push(devHomeBoardKey(namespace));
        args.push(board);
      }
    }
    const result = await publish(redis, keys, args);
    if (result === "published" || result === "unchanged" || result === "lost_lease" || result === "regressed") return result;
    throw new Error("Invalid lanes publication outcome.");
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
