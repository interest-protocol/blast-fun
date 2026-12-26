import { createHash, randomUUID } from "node:crypto";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import { APP_HOME_LAUNCHES_WINDOW, DEV_HOME_BOARD_MAX_BYTES, appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { SOCIAL_FEED_DELAYED_LAG_MS } from "@blast/core/modules/social/contracts/feed.ts";
import {
  HOME_LANES_FRESH_MS, HOME_LANES_PUBLISH_MS, HOME_LANES_SNAPSHOT_MAX_BYTES, homeLanesOf, homeLanesSnapshotKey, homeLanesSnapshotSchema,
} from "@blast/core/modules/social/contracts/home-lanes-wire.ts";

// One cached read fits well inside the lease; a pass that outlives it is not published.
const LEASE_MS = 3 * HOME_LANES_PUBLISH_MS;
const READ_BUDGET_MS = 2 * HOME_LANES_PUBLISH_MS;
/** The whole board, as Dev's own server answers it (`dev-home-publisher.ts`). */
export const devHomeBoardKey = (namespace: string) => homeLanesSnapshotKey(namespace) + ":dev-board:v1";

const claim = redisScript(`
local holder = redis.call('GET', KEYS[1])
if holder and holder ~= ARGV[1] then return false end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return redis.call('HGET', KEYS[2], 'revision') or '0'
`);

// Unchanged lanes only extend the key; changed lanes take the next revision. Dev's own source (ARGV[7] and up) must
// also not go back in time, and its whole board (KEYS[4]) lives as long as the lanes.
const publish = redisScript(`
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'lost_lease' end
local previous = redis.call('HMGET', KEYS[2], 'revision', 'digest', 'checkpoint', 'clock')
if (previous[1] or '0') ~= ARGV[2] then return 'lost_lease' end
if ARGV[7] then
  if previous[3] and tonumber(previous[3]) > tonumber(ARGV[7]) then return 'regressed' end
  if previous[4] and tonumber(previous[4]) > tonumber(ARGV[8]) then return 'regressed' end
  redis.call('HSET', KEYS[2], 'checkpoint', ARGV[7], 'clock', ARGV[8])
end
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

/** How long Dev may keep a board: no longer than its data stays current. */
function devTtlOf({ as_of }: AppHome, now: number): number {
  const lag = Math.max(as_of.lag_ms, now - as_of.timestamp_ms);
  return Math.min(HOME_LANES_FRESH_MS, SOCIAL_FEED_DELAYED_LAG_MS - lag + 1);
}

/** The board as Dev's key holds it; null when it is invalid or too large. */
function devBoardOf(board: AppHome): string | null {
  const parsed = appHomeSchema.safeParse(board);
  const wire = parsed.success ? JSON.stringify(parsed.data) : null;
  return wire !== null && Buffer.byteLength(wire) <= DEV_HOME_BOARD_MAX_BYTES ? wire : null;
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/**
 * The app Home's lanes for every hints process: one API process at a time (a Redis lease) reads the
 * board Launches shows (the route's own cached read) and stores its lanes under
 * `homeLanesSnapshotKey`. Hints processes poll it (`HomeLaneFeed`). The other API processes only read
 * the board, to have it ready for their own visitors.
 */
export function createHomeLanesPublisher(options: Readonly<{
  redis: RedisCommands;
  namespace: string;
  visible: () => boolean;
  /** The app Home for `APP_HOME_LAUNCHES_WINDOW`. */
  read: () => Promise<AppHome>;
  /** Dev's own source, read straight from its replica: also keep the whole board under `devHomeBoardKey`. */
  publishDevBoard?: boolean;
  now?: () => number;
}>) {
  const { redis, namespace, visible, read, publishDevBoard = false, now = Date.now } = options;
  const key = homeLanesSnapshotKey(namespace);
  const lease = key + ":lease";
  const state = key + ":state";
  const holder = randomUUID();
  const shutdown = new AbortController();
  let active: ReturnType<typeof run> | undefined;
  let stopping: Promise<void> | undefined;

  async function run() {
    if (!visible() || shutdown.signal.aborted) return "disabled";
    const previous = await claim(redis, [lease, state], [holder, String(LEASE_MS)]);
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(READ_BUDGET_MS)]);
    signal.throwIfAborted(); // stopped while claiming: no read may start, nobody would handle its failure
    if (previous === null) {
      if (publishDevBoard) return "standby"; // Dev's read is no visitor's cache: a second one is only load
      // Each process answers Home from its own copy, so each keeps one: without this read, the first visitor
      // after a quiet spell waits for a whole build. The fleet's shared read lets the processes use one build.
      await untilAborted(read(), signal);
      return "standby";
    }
    if (typeof previous !== "string" || !/^(0|[1-9][0-9]*)$/.test(previous)) throw new Error("Invalid lanes revision.");
    const revision = Number(previous) + 1;
    if (!Number.isSafeInteger(revision)) throw new RangeError("Lanes revision exhausted.");
    // A hung read gives up at the budget (or at stop), so `tick` and `stop` never wait on it. The read is
    // the route's cached one, shared in flight with visitors, so it takes no signal (aborting it would fail
    // their requests); each of its queries ends at the replica pool's statement timeout
    // (`DATABASE_STATEMENT_TIMEOUT_MS`, 8 s by default), well inside the budget.
    const board = await untilAborted(read(), signal);
    if (!visible()) return "disabled";
    const ttl = publishDevBoard ? devTtlOf(board, now()) : HOME_LANES_FRESH_MS;
    if (!Number.isSafeInteger(ttl) || ttl <= 0) return "delayed";
    const clockMs = board.clock_ms;
    const lanes = homeLanesOf({ [APP_HOME_LAUNCHES_WINDOW]: board }, clockMs);
    // Validate what crosses to the hints processes: they refuse anything else.
    const snapshot = homeLanesSnapshotSchema.parse({ kind: "home_lanes", revision, clock_ms: clockMs, lanes });
    const wire = JSON.stringify(snapshot);
    if (Buffer.byteLength(wire) > HOME_LANES_SNAPSHOT_MAX_BYTES) throw new RangeError("Home lanes exceed their bound.");
    // Numbers' times (`t`, the pass's clock for an unpriced coin) stay out, so unchanged lanes are unchanged.
    const digest = createHash("sha256").update(JSON.stringify(lanes, (name, value: unknown) => name === "t" && typeof value === "number" ? undefined : value)).digest("hex");
    const devBoard = publishDevBoard ? devBoardOf(board) : null;
    const result = await publish(
      redis,
      [lease, state, key, ...(devBoard === null ? [] : [devHomeBoardKey(namespace)])],
      [
        holder, previous, String(revision), digest, wire, String(ttl),
        ...(publishDevBoard ? [String(board.as_of.checkpoint), String(clockMs)] : []), ...(devBoard === null ? [] : [devBoard]),
      ],
    );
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
