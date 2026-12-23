import { normalizeStructTag } from "@mysten/sui/utils";

import { observeMetric } from "@blast/core/lib/metrics.ts";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import { coinStatsFrameSchema } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { DiscoveryRow } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { APP_HOME_COLUMN_ROWS, APP_HOME_COLUMNS, appHomeLaneRows, compareBondingProgress, compareNewProgress, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import {
  HOME_LANE_FLUSH_MS, HOME_LANE_MAX_POOLS, HOME_LANES_FRESH_MS, HOME_LANES_SNAPSHOT_MAX_BYTES, advanceHomeLaneStat, encodeHomeLaneVariants,
  HOME_ROLLING_WINDOWS, homeLaneBucketsOf, homeLaneLaunchOf, homeLaneRollAt, homeLanesSnapshotKey, homeLanesSnapshotSchema, homeLanesStateKey, homeLaneStatOf, homeLaneTradeCounts,
  isOlderHomeLaneStat, lastTrade, mergeHomeLaneStat, rollHomeLaneStat, withHomeLaneObservations, type HomeLaneBuckets, type HomeLaneCoin, type HomeLaneFormat,
  type HomeLaneFrames, type HomeLaneMembership, type HomeLaneOrder, type HomeLanesSnapshot, type HomeLaneStat,
} from "@blast/core/modules/social/contracts/home-lanes.ts";
import { HOME_WINDOWS, type HomeTrendingWindow, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";

/** How often a hints process asks whether the API published new lanes (ours): one small probe, the body only on a new revision. */
export const HOME_LANES_POLL_MS = 250;

/**
 * The lanes key's body only when the publisher's revision or digest moved (both move with the body, in one
 * script; the digest also tells apart a revision a Redis flush reused): the key's remaining life (PTTL, ms;
 * -1 for none) when they are the caller's and the key is still there, else `[revision|digest, body, PTTL]`
 * (body "" when gone).
 */
const probe = redisScript(`
local state = redis.call('HMGET', KEYS[2], 'revision', 'digest')
local token = state[1] and (state[1] .. '|' .. (state[2] or '')) or ''
local ttl = redis.call('PTTL', KEYS[1])
if token ~= '' and token == ARGV[1] and ttl ~= -2 then return ttl end
return { token, redis.call('GETRANGE', KEYS[1], 0, ARGV[2]), ttl }
`);

/**
 * The lanes' membership from the API's publisher (`lanes-publisher.ts`): one small probe per poll per
 * hints process, whatever the number of tabs, and one bounded read of the body when it changed. A
 * snapshot is passed on only when its revision or its clock is newer; a lost or invalid key keeps the last lanes (their numbers stream on),
 * but marks them stale: the key lapses `HOME_LANES_FRESH_MS` after the publisher's last pass, and a
 * Redis that fails that long is no better. Tabs then show their recovery read until the key is back.
 */
export class HomeLaneFeed {
  readonly #redis: RedisCommands;
  readonly #key: string;
  readonly #state: string;
  readonly #pollMs: number;
  /** The publisher's revision the last body came with: a probe that finds it again skips the body. */
  #revision = "";
  #listener?: (snapshot: HomeLanesSnapshot) => void;
  #onStale?: (stale: boolean) => void;
  #latest?: { json: string; snapshot: HomeLanesSnapshot };
  /**
   * When the key last read would lapse (ms): stale once it is gone, or Redis cannot say past this. A key read
   * with one second of life left is good for one second, not a fresh `HOME_LANES_FRESH_MS`.
   */
  #freshUntil = Date.now() + HOME_LANES_FRESH_MS;
  #stale = false;
  #timer?: ReturnType<typeof setTimeout>;
  #stopped = false;

  constructor(redis: RedisCommands, namespace: string, pollMs = HOME_LANES_POLL_MS) {
    this.#redis = redis;
    this.#key = homeLanesSnapshotKey(namespace);
    this.#state = homeLanesStateKey(namespace);
    this.#pollMs = pollMs;
    void this.#poll();
  }

  /** One listener (the process's relay): it gets the latest snapshot now, then each newer one, and each change of staleness. */
  subscribe(listener: (snapshot: HomeLanesSnapshot) => void, onStale?: (stale: boolean) => void): void {
    this.#listener = listener;
    this.#onStale = onStale;
    if (this.#latest) listener(this.#latest.snapshot);
    if (this.#stale) onStale?.(true);
  }

  #setStale(stale: boolean): void {
    if (stale === this.#stale) return;
    this.#stale = stale;
    this.#onStale?.(stale);
  }

  /** The key is there with `ttlMs` of life left (negative: Redis did not say). */
  #seen(ttlMs: number): void {
    this.#freshUntil = Date.now() + (ttlMs >= 0 ? Math.min(ttlMs, HOME_LANES_FRESH_MS) : HOME_LANES_FRESH_MS);
    this.#setStale(false);
  }

  /** No readable key this poll: stale once the last key read would have lapsed (`HOME_LANES_FRESH_MS` from start, at first). */
  #age(): void {
    if (Date.now() > this.#freshUntil) this.#setStale(true);
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#listener = undefined;
    this.#onStale = undefined;
  }

  /** A body whose revision moved: a new snapshot reaches the listener; the same body only counts as seen. */
  #read(json: string, revision: string, ttlMs: number): void {
    if (json === this.#latest?.json) {
      this.#revision = revision;
      return this.#seen(ttlMs);
    }
    const result = homeLanesSnapshotSchema.safeParse(JSON.parse(json));
    // An unreadable key counts as no publisher: it ages like a Redis error, and is read again next poll.
    if (!result.success) return this.#age();
    // Newer is a higher revision, or a newer clock (the revision starts over after a Redis flush).
    const latest = this.#latest?.snapshot;
    if (latest && result.data.revision <= latest.revision && result.data.clock_ms <= latest.clock_ms) return this.#age();
    this.#listener?.(result.data);
    this.#latest = { json, snapshot: result.data };
    this.#revision = revision;
    this.#seen(ttlMs);
  }

  async #poll(): Promise<void> {
    try {
      // GETRANGE bounds the bytes returned even if a malformed writer stored a huge string; its end is inclusive.
      const reply = await probe(this.#redis, [this.#key, this.#state], [this.#revision, String(HOME_LANES_SNAPSHOT_MAX_BYTES - 1)]);
      if (this.#stopped) return;
      if (typeof reply === "number") return this.#seen(reply);
      const [revision, json, ttl] = Array.isArray(reply) ? reply : ["", reply];
      // The key lapsed, or was never written: the publisher has not written for `HOME_LANES_FRESH_MS`.
      if (typeof json !== "string" || !json) {
        // A key written again later may reuse the revision (a Redis flush restarts it): read its body then.
        this.#revision = "";
        return this.#setStale(true);
      }
      this.#read(json, typeof revision === "string" ? revision : "", typeof ttl === "number" ? ttl : -1);
    } catch {
      // Keep the last lanes: a Redis blip must not empty every Home. A long outage marks them stale.
      if (!this.#stopped) this.#age();
    } finally {
      if (!this.#stopped) this.#timer = setTimeout(() => void this.#poll(), this.#pollMs).unref();
    }
  }
}

type Send = (bytes: Uint8Array) => void;
type Lane = {
  coins: Map<number, HomeLaneCoin>;
  /** Coin key (normalized type) to id. */
  ids: Map<string, number>;
  next: number;
  /** Per-window publisher ids, including rows temporarily displaced by a launch. */
  indexed: HomeLaneOrder;
  order: HomeLaneOrder;
  seq: number;
  loaded: boolean;
  whole: boolean;
  added: Set<number>;
  changed: Set<number>;
  dropped: Set<number>;
  orderChanged: boolean;
  /** Launches the discovery stream added before the API's lanes had them: id to launch time. */
  launched: Map<number, number>;
  newestBorn: number;
  listeners: Map<Send, HomeLaneFormat>;
  snapshot?: { seq: number; frames: HomeLaneFrames };
  /**
   * Each coin's newest `5m` minutes and `1m` slices this lane took, and when one next leaves its window. Kept per
   * lane: a lane whose numbers moved past a frame (a lifecycle frame) refuses it, and keeps the buckets its windows roll by.
   */
  rolls: Map<number, Roll>;
  /** The windows whose volume a read set and no stream frame has replaced since (see `withRead`). */
  readOwned: Map<number, Set<HomeTrendingWindow>>;
};
type Roll = { buckets: HomeLaneBuckets; rollAt: number };

const NO_ORDER: HomeLaneOrder = Object.freeze({ "5m": [], "1h": [], "6h": [], "24h": [] });
/** Past this, ids start over in a fresh snapshot, so they stay small. */
const MAX_ID = 60_000;
/** Pools go 1h first: the window a Home opens on. */
const POOL_WINDOWS: readonly HomeWindow[] = ["1h", "5m", "6h", "24h"];

const keyOf = (coinType: string) => {
  try {
    return normalizeStructTag(coinType);
  } catch {
    return coinType;
  }
};
const liveCurve = (coin: HomeLaneCoin) => coin.pool?.startsWith("blast_curve:") && coin.cl === "live" && coin.s.l === "live";
const curveSummary = coinStatsFrameSchema.pick({ coin: true, pool_key: true, lifecycle: true, windows: true });

const shown = (stat: HomeLaneStat) => JSON.stringify([stat.l, stat.m, stat.c, stat.h, stat.ht, stat.hk, stat.hs, stat.hb, stat.p, stat.w, stat.wu, stat.a, stat.dv, stat.rv, stat.n, stat.nt, stat.dw, stat.t10, stat.sn, stat.ib, stat.bb, stat.lq, stat.fe, stat.fl, stat.flt]);
// Everything but the id and the numbers (JSON drops the undefined keys).
const identity = (coin: HomeLaneCoin) => JSON.stringify({ ...coin, s: undefined, i: undefined });
const sameOrder = (a: HomeLaneOrder, b: HomeLaneOrder) => HOME_WINDOWS.every((window) => a[window].join() === b[window].join());
/** Use the latest fill before taking the visible rows, including launches ahead of the read. */
function progressOrder(coins: ReadonlyMap<number, HomeLaneCoin>, fresh: boolean) {
  const compare = fresh ? compareNewProgress : compareBondingProgress;
  const position = (id: number) => {
    const coin = coins.get(id)!;
    return { coinType: coin.coin, progressBps: coin.s.p, launchedMs: coin.born };
  };
  return (a: number, b: number) => compare(position(a), position(b));
}

/** A presale past its end and short of its target leaves with the next read, so it holds no seat until then. */
const holdsSeat = (sale: HomeLaneCoin["r"], nowMs: number) => sale !== undefined && (sale[4] > nowMs || BigInt(sale[0]) >= BigInt(sale[1]));

const isRolling = (window: string) => (HOME_ROLLING_WINDOWS as readonly string[]).includes(window);

/** The windows whose volume a read supplies: the reads' until a stream frame carries them. */
const readWindows = (read: HomeLaneStat): Set<HomeTrendingWindow> =>
  new Set((Object.keys(read.w) as HomeTrendingWindow[]).filter((window) => read.w[window]?.[0] !== undefined));

/**
 * The read's numbers against the stream's. A streamed coin keeps its own and takes from the read only
 * what it lacks, unless the read was priced later (its pool no longer streams): then the read's
 * numbers win, under the stream's checkpoint so a tab's merge still takes them, and each window keeps
 * the streamed move (the read names none). A read with no price time (`t` is its clock) never wins.
 *
 * A window a read set stays the reads' (`owned`) until a stream frame carries it: each later read
 * replaces its volume even at the same price time, so a quiet coin's volume keeps falling as trades
 * leave the window. A rolling window a read takes has `wu` 0: the stream's buckets no longer roll it,
 * and a tab's merge takes its volume as given, unknown included (a held volume and deadline go).
 */
export function withRead(current: HomeLaneStat, read: HomeLaneStat, clockMs: number, owned: ReadonlySet<HomeTrendingWindow> = new Set()): Readonly<{ stat: HomeLaneStat; owned: ReadonlySet<HomeTrendingWindow> }> {
  if (current.k === 0) return { stat: withHomeLaneObservations(read, current), owned: readWindows(read) };
  const stat = withHomeLaneObservations(current, read);
  const wins = read.t !== clockMs && read.t > current.t;
  const w = { ...read.w, ...current.w };
  const { wu: rolled, ...rest } = stat;
  const wu = { ...rolled };
  const taken = new Set(owned);
  for (const window of Object.keys(read.w) as HomeTrendingWindow[]) {
    const volume = read.w[window]?.[0];
    if (volume === undefined || (!wins && !owned.has(window))) continue;
    w[window] = [volume, current.w[window]?.[1] ?? null];
    taken.add(window);
    if (isRolling(window)) wu[window as keyof typeof wu] = 0;
  }
  const numbers = wins
    ? { t: read.t, m: read.m ?? current.m, c: read.c ?? current.c, h: stat.ht === undefined ? read.h ?? stat.h : stat.h, p: read.p ?? current.p }
    : { m: current.m ?? read.m, c: current.c ?? read.c, p: current.p ?? read.p };
  return { stat: { ...rest, ...(Object.keys(wu).length ? { wu } : {}), ...numbers, w, ...lastTrade(current.a, read.a) }, owned: taken };
}

/**
 * The app Home's three lanes on one hints process, shared by every tab on them. It holds each lane's
 * coins (from the API's lanes, plus New launches from the discovery stream), merges each coin's
 * newest `coin_stats`, and every `HOME_LANE_FLUSH_MS` sends each changed lane once: the frames are
 * encoded once and the same bytes go to every listener. A tab that joins gets the lane whole first.
 * `onPools` hears the pools the lanes want streamed, best first.
 */
export class HomeLanes {
  readonly #lanes: Record<AppHomeColumn, Lane>;
  readonly #onPools: (pools: readonly string[]) => void;
  readonly #flushMs: number;
  #pools = "";
  #timer?: ReturnType<typeof setInterval>;
  /** The last discovery page that came before New first loaded: replayed once it does. */
  #earlyLaunches?: { rows: readonly DiscoveryRow[]; atMs: number };
  /** Launch keys at New's `newestBorn`: another launch at the same time still joins, these do not again. */
  #bornAtNewest = new Set<string>();
  /** `windows` and `health` blocks the schema dropped since the last log line, logged at most once a minute. */
  #droppedBlocks = { windows: 0, health: 0 };
  #droppedLoggedAt = 0;
  /** The soonest `rollAt` of any lane's coin (`Lane.rolls`): until then a flush rolls nothing. */
  #rollAt = Number.POSITIVE_INFINITY;

  constructor(onPools: (pools: readonly string[]) => void, flushMs = HOME_LANE_FLUSH_MS) {
    this.#onPools = onPools;
    this.#flushMs = flushMs;
    const lane = (): Lane => ({
      coins: new Map(), ids: new Map(), next: 0, indexed: NO_ORDER, order: NO_ORDER, seq: 0, loaded: false, whole: false,
      added: new Set(), changed: new Set(), dropped: new Set(), orderChanged: false, launched: new Map(), newestBorn: 0, listeners: new Map(),
      rolls: new Map(), readOwned: new Map(),
    });
    this.#lanes = { new: lane(), graduating: lane(), graduated: lane() };
  }

  /** Only report published sequences. A new baseline may still be waiting for its first flush. */
  sequences(): Partial<Record<AppHomeColumn, number>> {
    const result: Partial<Record<AppHomeColumn, number>> = {};
    for (const name of APP_HOME_COLUMNS) {
      const lane = this.#lanes[name];
      if (lane.listeners.size && lane.loaded && !lane.whole) result[name] = lane.seq;
    }
    return result;
  }

  /** Whether any tab is on a lane. */
  get listening(): boolean {
    return APP_HOME_COLUMNS.some((lane) => this.#lanes[lane].listeners.size > 0);
  }

  /** The pools the lanes want streamed, best first, at most `HOME_LANE_MAX_POOLS`. */
  pools(): readonly string[] {
    const pools = new Set<string>();
    const add = (lane: Lane, window: HomeWindow, rank: number) => {
      const pool = lane.coins.get(lane.order[window][rank]!)?.pool;
      if (pool && pools.size < HOME_LANE_MAX_POOLS) pools.add(pool);
    };
    for (const name of ["new", "graduating"] as const) {
      const lane = this.#lanes[name];
      for (const window of POOL_WINDOWS) for (let rank = 0; rank < lane.order[window].length; rank++) add(lane, window, rank);
    }
    const graduated = this.#lanes.graduated;
    for (let rank = 0; rank < APP_HOME_COLUMN_ROWS; rank++) for (const window of POOL_WINDOWS) add(graduated, window, rank);
    // A launch may briefly displace an indexed New row. Keep its updates within the spare pool budget.
    for (const coin of this.#lanes.new.coins.values()) {
      if (pools.size >= HOME_LANE_MAX_POOLS) break;
      if (coin.pool) pools.add(coin.pool);
    }
    return [...pools];
  }

  join(name: AppHomeColumn, send: Send, format: HomeLaneFormat = "legacy"): void {
    const lane = this.#lanes[name];
    if (!lane.listeners.size) this.#clean(lane);
    lane.listeners.set(send, format);
    if (lane.loaded) for (const frame of this.#snapshot(name, lane)[format]) send(frame);
    // A refused send can stop the tab (and leave) while the snapshot goes out.
    if (!this.listening) return;
    this.#timer ??= setInterval(() => this.flush(), this.#flushMs);
    this.#timer.unref?.();
  }

  leave(name: AppHomeColumn, send: Send): void {
    this.#lanes[name].listeners.delete(send);
    if (!this.listening) {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
    for (const lane of APP_HOME_COLUMNS) {
      this.#lanes[lane].listeners.clear();
      this.#lanes[lane].rolls.clear();
    }
    this.#earlyLaunches = undefined;
    this.#bornAtNewest.clear();
    this.#rollAt = Number.POSITIVE_INFINITY;
  }

  /** The API's lanes: coins keep their ids; new ones are added, gone ones dropped, numbers merged. */
  apply(snapshot: HomeLanesSnapshot): void {
    // A curve can move between lanes without a new subscription. Keep only the prior
    // membership's counts, and carry them across a read only for the same live curve.
    const curves = new Map<string, HomeLaneCoin>();
    for (const lane of Object.values(this.#lanes)) for (const coin of lane.coins.values()) {
      if (!coin.s.n || coin.s.nt === undefined || !liveCurve(coin)) continue;
      const key = keyOf(coin.coin);
      if (coin.s.nt > (curves.get(key)?.s.nt ?? -1)) curves.set(key, coin);
    }
    for (const name of APP_HOME_COLUMNS) this.#applyLane(this.#lanes[name], snapshot.lanes[name], snapshot.clock_ms, curves);
    this.#syncPools();
    const early = this.#earlyLaunches;
    this.#earlyLaunches = undefined;
    if (early) this.launches(early.rows, early.atMs);
  }

  /**
   * A live curve is the coin's only tape until migration. Its opening snapshot covers quiet
   * coins that may never send another coin_stats. DEX pool totals are not coin totals.
   */
  curveSnapshot(pool: string, summary: unknown, checkpoint: number, atMs: number): boolean {
    let applied = false;
    const parsed = curveSummary.safeParse(summary);
    if (!parsed.success || parsed.data.pool_key !== pool || parsed.data.lifecycle !== "live") return false;
    const n = homeLaneTradeCounts(parsed.data);
    if (!n["24h"]) return false;
    const key = keyOf(parsed.data.coin);
    for (const name of APP_HOME_COLUMNS) {
      const lane = this.#lanes[name];
      const id = lane.ids.get(key);
      const coin = id === undefined ? undefined : lane.coins.get(id);
      if (!coin || coin.pool !== pool || !liveCurve(coin)) continue;
      if (checkpoint < coin.s.k || atMs <= (coin.s.nt ?? -1)) continue;
      applied = true;
      this.#setStat(lane, coin, { ...coin.s, n, nt: atMs });
    }
    return applied;
  }

  /** A `coin_stats` frame from a held pool: each lane holding the coin takes it when it is newer. */
  stats(frame: unknown): boolean {
    let applied = false;
    const parsed = coinStatsFrameSchema.safeParse(frame);
    if (!parsed.success) return false;
    this.#countDropped(frame, parsed.data);
    const buckets = homeLaneBucketsOf(parsed.data);
    const stat = homeLaneStatOf(parsed.data, buckets);
    const key = keyOf(parsed.data.coin);
    const nowMs = Date.now();
    for (const name of APP_HOME_COLUMNS) {
      const lane = this.#lanes[name];
      const id = lane.ids.get(key);
      const coin = id === undefined ? undefined : lane.coins.get(id);
      if (!coin) continue;
      const merged = mergeHomeLaneStat(coin.s, stat);
      // A lane that refuses the frame keeps its buckets, so the windows it holds keep rolling by them.
      const accepted = !isOlderHomeLaneStat(coin.s, stat);
      if (accepted) {
        this.#streamed(lane, coin.i, stat);
        if (coin.pool === parsed.data.pool_key) applied = true;
      }
      const roll = accepted ? this.#keepRoll(lane, coin.i, buckets, nowMs) : lane.rolls.get(coin.i)?.buckets;
      // The frame can arrive after a bucket left: roll it to now before it is sent.
      this.#setStat(lane, coin, roll ? rollHomeLaneStat(merged, roll, nowMs) : merged);
    }
    return applied;
  }

  /** A stream frame the lane took: each window it carries is the stream's again, not the reads'. */
  #streamed(lane: Lane, id: number, stat: HomeLaneStat): void {
    const owned = lane.readOwned.get(id);
    if (!owned) return;
    // Only a window whose volume the merge takes from the frame (a roll deadline, or a known volume) is the stream's
    // again; one the frame leaves unknown keeps its held volume, which the next read may still replace.
    for (const window of Object.keys(stat.w) as HomeTrendingWindow[]) {
      const until = (stat.wu as Partial<Record<HomeTrendingWindow, number>> | undefined)?.[window];
      if (until !== undefined || stat.w[window]?.[0] != null) owned.delete(window);
    }
    if (!owned.size) lane.readOwned.delete(id);
  }

  /**
   * The lane coin's buckets after a frame it took: each window the frame carries replaces the held one, a window it
   * omits keeps its held buckets (as the stat keeps its volume and `wu`). Returns them; they are kept while one is still to leave.
   */
  #keepRoll(lane: Lane, id: number, next: HomeLaneBuckets, nowMs: number): HomeLaneBuckets {
    const held = lane.rolls.get(id)?.buckets;
    const kept: HomeLaneBuckets = held ? { ...next, w: { ...held.w, ...next.w } } : next;
    const rollAt = homeLaneRollAt(kept, nowMs);
    if (rollAt === undefined) {
      lane.rolls.delete(id);
      return kept;
    }
    lane.rolls.set(id, { buckets: kept, rollAt });
    this.#rollAt = Math.min(this.#rollAt, rollAt);
    return kept;
  }

  /**
   * Rolls each lane coin whose next bucket has left its window: one pass over the held coins per rollover, whatever
   * the number of tabs, and the changes go out in this flush. Coins a lane no longer holds, or with nothing left to roll, are let go.
   */
  #roll(nowMs: number): void {
    if (nowMs < this.#rollAt) return;
    let soonest = Number.POSITIVE_INFINITY;
    for (const name of APP_HOME_COLUMNS) {
      const lane = this.#lanes[name];
      for (const [id, held] of lane.rolls) {
        const coin = lane.coins.get(id);
        if (!coin) {
          lane.rolls.delete(id);
          continue;
        }
        if (held.rollAt <= nowMs) {
          this.#setStat(lane, coin, rollHomeLaneStat(coin.s, held.buckets, nowMs));
          const rollAt = homeLaneRollAt(held.buckets, nowMs);
          if (rollAt === undefined) {
            lane.rolls.delete(id);
            continue;
          }
          held.rollAt = rollAt;
        }
        soonest = Math.min(soonest, held.rollAt);
      }
    }
    this.#rollAt = soonest;
  }

  /** Counts a block the reader sent that did not parse (`.catch(undefined)` dropped it); one log line a minute. */
  #countDropped(frame: unknown, parsed: { windows?: unknown; health?: unknown }): void {
    const sent = frame as { windows?: unknown; health?: unknown };
    if (sent.windows != null && parsed.windows === undefined) this.#droppedBlocks.windows++;
    if (sent.health != null && parsed.health === undefined) this.#droppedBlocks.health++;
    const { windows, health } = this.#droppedBlocks;
    const now = Date.now();
    if (windows + health === 0 || now - this.#droppedLoggedAt < 60_000) return;
    this.#droppedLoggedAt = now;
    this.#droppedBlocks = { windows: 0, health: 0 };
    observeMetric("home_lanes.coin_stats.dropped_blocks", { windows, health });
  }

  /** A curve's `lifecycle` frame: the coin on that pool moves to the stage it reports. */
  lifecycle(pool: string, stage: unknown, checkpoint: number): boolean {
    let applied = false;
    for (const name of APP_HOME_COLUMNS) {
      const lane = this.#lanes[name];
      for (const coin of lane.coins.values()) {
        // A stat that names no stage starts from the read's curve stage.
        if (coin.pool !== pool || checkpoint <= coin.s.k) continue;
        const current = { ...coin.s, l: coin.s.l ?? coin.cl ?? null };
        const next = advanceHomeLaneStat(current, typeof stage === "string" ? stage : null);
        if (next === current) continue;
        applied = true;
        this.#setStat(lane, coin, next);
      }
    }
    return applied;
  }

  /** The discovery stream's New page: a launch newer than every coin in New joins it at once. */
  launches(rows: readonly DiscoveryRow[], atMs: number): void {
    const lane = this.#lanes.new;
    if (!lane.loaded) {
      this.#earlyLaunches = { rows, atMs };
      return;
    }
    let added = false;
    for (const row of rows.toSorted((a, b) => a.createdAtMs - b.createdAtMs)) {
      const key = keyOf(row.coinType);
      if (row.createdAtMs < lane.newestBorn || lane.ids.has(key) || this.#lanes.graduating.ids.has(key) || this.#lanes.graduated.ids.has(key)) continue;
      // At the watermark, only a launch not already taken (and maybe pushed out since) joins.
      if (row.createdAtMs === lane.newestBorn && this.#bornAtNewest.has(key)) continue;
      const coin = homeLaneLaunchOf(row, lane.next, atMs);
      if (!coin) continue;
      lane.next++;
      lane.ids.set(key, coin.i);
      lane.coins.set(coin.i, coin);
      lane.launched.set(coin.i, row.createdAtMs);
      lane.added.add(coin.i);
      this.#bornAt(lane, row.createdAtMs, key);
      added = true;
    }
    if (!added) return;
    this.#rank(lane);
    // A launch pushed out of every window's top 20 leaves, so New stays bounded while the API's read is late.
    const ordered = new Set(HOME_WINDOWS.flatMap((window) => lane.order[window]));
    for (const [key, id] of lane.ids) {
      if (!lane.launched.has(id) || ordered.has(id)) continue;
      lane.ids.delete(key);
      this.#drop(lane, id);
    }
    this.#syncPools();
  }

  /** Sends each changed lane once. Public for tests; a timer runs it while any tab listens. */
  flush(): void {
    this.#roll(Date.now());
    this.#rankChanges();
    for (const name of APP_HOME_COLUMNS) {
      const lane = this.#lanes[name];
      if (!lane.listeners.size) {
        this.#clean(lane);
        continue;
      }
      if (!lane.loaded) continue;
      const frames = lane.whole ? this.#whole(name, lane) : this.#delta(name, lane);
      // A delta that cannot be encoded resends the lane whole on the next tick.
      if (!frames) continue;
      this.#clean(lane);
      for (const [send, format] of [...lane.listeners]) for (const frame of frames[format]) send(frame);
    }
  }

  #whole(name: AppHomeColumn, lane: Lane): HomeLaneFrames {
    lane.seq++;
    return this.#snapshot(name, lane);
  }

  #delta(name: AppHomeColumn, lane: Lane): HomeLaneFrames | null {
    const add = [...lane.added].flatMap((id) => lane.coins.get(id) ?? []);
    const stat = [...lane.changed].filter((id) => !lane.added.has(id)).flatMap((id) => {
      const coin = lane.coins.get(id);
      return coin ? [{ ...coin.s, i: id }] : [];
    });
    try {
      const frames = encodeHomeLaneVariants(name, lane.seq + 1, {
        add, stat, drop: [...lane.dropped], ...(lane.orderChanged ? { order: lane.order } : {}),
      });
      lane.seq += frames.current.length;
      return frames;
    } catch {
      lane.whole = true;
      return null;
    }
  }

  #applyLane(lane: Lane, membership: HomeLaneMembership, clockMs: number, curves: ReadonlyMap<string, HomeLaneCoin>): void {
    if (lane.next + membership.coins.length > MAX_ID) {
      Object.assign(lane, { coins: new Map(), ids: new Map(), next: 0, launched: new Map(), rolls: new Map(), readOwned: new Map() });
      lane.whole = true;
    }
    if (!lane.loaded) lane.whole = true;
    lane.loaded = true;
    const { ids, byIndex } = this.#merge(lane, membership, clockMs, curves);
    this.#keepLaunches(lane, ids, clockMs);
    lane.ids = ids;
    lane.indexed = Object.fromEntries(HOME_WINDOWS.map((window) => [
      window, membership.order[window].map((index) => byIndex[index]!),
    ])) as Record<HomeWindow, number[]>;
    this.#rank(lane);
    for (const [key, id] of lane.ids) this.#bornAt(lane, lane.coins.get(id)?.born ?? 0, key);
  }

  /** Moves the watermark up to `born`, and notes `key` as taken there. */
  #bornAt(lane: Lane, born: number, key: string): void {
    if (lane !== this.#lanes.new || born < lane.newestBorn) return;
    if (born > lane.newestBorn) this.#bornAtNewest.clear();
    lane.newestBorn = born;
    this.#bornAtNewest.add(key);
  }

  /** The read's coins under their ids (new ones get the next), marked added or changed. */
  #merge(lane: Lane, membership: HomeLaneMembership, clockMs: number, curves: ReadonlyMap<string, HomeLaneCoin>): { ids: Map<string, number>; byIndex: number[] } {
    const ids = new Map<string, number>();
    const byIndex: number[] = [];
    for (const read of membership.coins) {
      const key = keyOf(read.coin);
      const id = lane.ids.get(key) ?? lane.next++;
      const known = lane.coins.get(id);
      // A coin first seen in a read owns every window the read supplies, so a later read can still correct it.
      const merged = known ? withRead(known.s, read.s, clockMs, lane.readOwned.get(id)) : { stat: read.s, owned: readWindows(read.s) };
      if (merged.owned.size) lane.readOwned.set(id, new Set(merged.owned));
      else lane.readOwned.delete(id);
      const prior = curves.get(key);
      let stat = merged.stat;
      // withRead keeps streamed fields after a market checkpoint. A changed curve
      // must not inherit its predecessor's tally, even after a lifecycle advance.
      if (known?.pool?.startsWith("blast_curve:") && known.cl === "live" && (known.pool !== read.pool || !liveCurve(read))) {
        stat = { ...stat, n: read.s.n, nt: read.s.nt };
      }
      const carry = prior && prior.pool === read.pool && liveCurve(read) && stat.l === "live" && (prior.s.nt ?? -1) > (stat.nt ?? -1);
      const coin: HomeLaneCoin = { ...read, i: id, s: carry ? { ...stat, n: prior.s.n, nt: prior.s.nt } : stat };
      if (!known || identity(known) !== identity(coin)) lane.added.add(id);
      else if (shown(known.s) !== shown(coin.s)) lane.changed.add(id);
      lane.coins.set(id, coin);
      lane.launched.delete(id);
      ids.set(key, id);
      byIndex[read.i] = id;
    }
    return { ids, byIndex };
  }

  /** A launch the API's read predates stays eligible until a read after it leaves it out; other missing coins drop. */
  #keepLaunches(lane: Lane, ids: Map<string, number>, clockMs: number): void {
    for (const [key, id] of lane.ids) {
      if (ids.has(key)) continue;
      const born = lane.launched.get(id);
      if (born !== undefined && born > clockMs) {
        ids.set(key, id);
      } else {
        this.#drop(lane, id);
      }
    }
  }

  #snapshot(name: AppHomeColumn, lane: Lane): HomeLaneFrames {
    // One snapshot per seq: a tab that joins later in the tick takes it, and the next delta carries every change since.
    if (lane.snapshot?.seq === lane.seq) return lane.snapshot.frames;
    const frames = encodeHomeLaneVariants(name, lane.seq, { whole: true, add: [...lane.coins.values()], order: lane.order });
    lane.snapshot = { seq: lane.seq, frames };
    return frames;
  }

  #setStat(lane: Lane, coin: HomeLaneCoin, next: HomeLaneStat): void {
    if (next === coin.s) return;
    lane.coins.set(coin.i, { ...coin, s: next });
    if (shown(next) === shown(coin.s)) return;
    lane.changed.add(coin.i);
  }

  #rankChanges(): void {
    for (const lane of [this.#lanes.new, this.#lanes.graduating]) {
      if (lane.changed.size) this.#rank(lane);
    }
    if (this.#lanes.new.orderChanged && this.#lanes.new.launched.size) this.#syncPools();
  }

  /** Graduated keeps the publisher's order. Both curve lanes can have newer streamed progress. */
  #rank(lane: Lane): void {
    const compare = lane === this.#lanes.graduated ? undefined : progressOrder(lane.coins, lane === this.#lanes.new);
    const order = Object.fromEntries(HOME_WINDOWS.map((window) => {
      const ids = [...lane.indexed[window], ...lane.launched.keys()];
      if (!compare) return [window, ids.slice(0, APP_HOME_COLUMN_ROWS)];
      return [window, appHomeLaneRows(ids.sort(compare), (id) => holdsSeat(lane.coins.get(id)?.r, Date.now()))];
    })) as Record<HomeWindow, number[]>;
    if (sameOrder(order, lane.order)) return;
    lane.order = order;
    lane.orderChanged = true;
  }

  #drop(lane: Lane, id: number): void {
    lane.coins.delete(id);
    lane.rolls.delete(id);
    lane.readOwned.delete(id);
    lane.launched.delete(id);
    lane.added.delete(id);
    lane.changed.delete(id);
    lane.dropped.add(id);
  }

  #clean(lane: Lane): void {
    // The cached snapshot holds only until the pending changes it may lack are sent or discarded.
    lane.snapshot = undefined;
    lane.whole = false;
    lane.added.clear();
    lane.changed.clear();
    lane.dropped.clear();
    lane.orderChanged = false;
  }

  #syncPools(): void {
    const pools = this.pools();
    const key = pools.join();
    if (key === this.#pools) return;
    this.#pools = key;
    this.#onPools(pools);
  }
}
