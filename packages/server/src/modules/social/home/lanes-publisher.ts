import { createHash, randomUUID } from "node:crypto";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOWS, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import {
  HOME_LANES_FRESH_MS, HOME_LANES_PUBLISH_MS, HOME_LANES_SNAPSHOT_MAX_BYTES, homeLanesOf, homeLanesSnapshotKey, homeLanesSnapshotSchema,
} from "@blast/core/modules/social/contracts/home-lanes-wire.ts";

// Four cached window reads fit well inside the lease; a pass that outlives it is not published.
const LEASE_MS = 3 * HOME_LANES_PUBLISH_MS;
const READ_BUDGET_MS = 2 * HOME_LANES_PUBLISH_MS;
/** The windows build one at a time (`createRefreshTurns`), so the day, which Home opens on, asks first. */
const READ_ORDER = HOME_WINDOWS.toReversed();

const claim = redisScript(`
local holder = redis.call('GET', KEYS[1])
if holder and holder ~= ARGV[1] then return false end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return redis.call('HGET', KEYS[2], 'revision') or '0'
`);

// Unchanged lanes only extend the key; changed lanes take the next revision.
const publish = redisScript(`
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'lost_lease' end
local previous = redis.call('HMGET', KEYS[2], 'revision', 'digest')
if (previous[1] or '0') ~= ARGV[2] then return 'lost_lease' end
if previous[2] == ARGV[4] and redis.call('PEXPIRE', KEYS[3], ARGV[6]) == 1 then return 'unchanged' end
redis.call('HSET', KEYS[2], 'revision', ARGV[3], 'digest', ARGV[4])
redis.call('SET', KEYS[3], ARGV[5], 'PX', ARGV[6])
return 'published'
`);

const release = redisScript(`
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`);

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
 * app Home for the four windows (the route's own cached read) and stores the lanes under
 * `homeLanesSnapshotKey`. Hints processes poll it (`HomeLaneFeed`).
 */
export function createHomeLanesPublisher(options: Readonly<{
  redis: RedisCommands;
  namespace: string;
  visible: () => boolean;
  read: (window: HomeWindow) => Promise<AppHome>;
}>) {
  const { redis, namespace, visible, read } = options;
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
    if (previous === null) return "standby";
    if (typeof previous !== "string" || !/^(0|[1-9][0-9]*)$/.test(previous)) throw new Error("Invalid lanes revision.");
    const revision = Number(previous) + 1;
    if (!Number.isSafeInteger(revision)) throw new RangeError("Lanes revision exhausted.");
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(READ_BUDGET_MS)]);
    signal.throwIfAborted(); // stopped while claiming: no read may start, nobody would handle its failure
    // A hung read gives up at the budget (or at stop), so `tick` and `stop` never wait on it. The read is
    // the route's cached one, shared in flight with visitors, so it takes no signal (aborting it would fail
    // their requests); each of its queries ends at the replica pool's statement timeout
    // (`DATABASE_STATEMENT_TIMEOUT_MS`, 8 s by default), well inside the budget.
    const reads = await untilAborted(Promise.all(READ_ORDER.map((window) => read(window))), signal);
    if (!visible()) return "disabled";
    const byWindow = Object.fromEntries(READ_ORDER.map((window, index) => [window, reads[index]!])) as Record<HomeWindow, AppHome>;
    const clockMs = Math.min(...reads.map((each) => each.clock_ms));
    const lanes = homeLanesOf(byWindow, clockMs);
    // Validate what crosses to the hints processes: they refuse anything else.
    const snapshot = homeLanesSnapshotSchema.parse({ kind: "home_lanes", revision, clock_ms: clockMs, lanes });
    const wire = JSON.stringify(snapshot);
    if (Buffer.byteLength(wire) > HOME_LANES_SNAPSHOT_MAX_BYTES) throw new RangeError("Home lanes exceed their bound.");
    // Numbers' times (`t`, the pass's clock for an unpriced coin) stay out, so unchanged lanes are unchanged.
    const digest = createHash("sha256").update(JSON.stringify(lanes, (name, value: unknown) => name === "t" && typeof value === "number" ? undefined : value)).digest("hex");
    const result = await publish(redis, [lease, state, key], [holder, previous, String(revision), digest, wire, String(HOME_LANES_FRESH_MS)]);
    if (result === "published" || result === "unchanged" || result === "lost_lease") return result;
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
