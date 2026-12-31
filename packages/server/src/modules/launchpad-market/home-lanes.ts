import { normalizeStructTag } from "@mysten/sui/utils";

import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { coinStatsFrameSchema } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { DiscoveryRow } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { APP_HOME_COLUMN_ROWS, APP_HOME_COLUMNS, appHomeLaneRows, appHomeNewRows, compareBondingProgress, compareNewProgress, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import {
  HOME_LANE_FLUSH_MS, HOME_LANE_MAX_POOLS, HOME_LANES_FRESH_MS, HOME_LANES_SNAPSHOT_MAX_BYTES, advanceHomeLaneStat, encodeHomeLaneFrames,
  homeLaneLaunchOf, homeLanesSnapshotKey, homeLanesSnapshotSchema, homeLaneStatOf, lastTrade, mergeHomeLaneStat,
  type HomeLaneCoin, type HomeLaneMembership, type HomeLaneOrder, type HomeLanesSnapshot, type HomeLaneStat,
} from "@blast/core/modules/social/contracts/home-lanes-wire.ts";
import { HOME_WINDOWS, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";

/**
 * The lanes' membership from the API's publisher (`lanes-publisher.ts`): one bounded Redis read per
 * poll per hints process, whatever the number of tabs. A snapshot is passed on only when its
 * revision or its clock is newer; a lost or invalid key keeps the last lanes (their numbers stream on),
 * but marks them stale: the key lapses `HOME_LANES_FRESH_MS` after the publisher's last pass, and a
 * Redis that fails that long is no better. Tabs then show their recovery read until the key is back.
 */
type ParsedStatBlocks = { windows?: unknown; health?: { readonly [key: string]: unknown; top25_bps?: unknown } | null };

/**
 * The blocks of a coin_stats frame that parsing dropped (`.catch(undefined)`): a whole `windows` or `health`
 * block, or a `top25_bps` that dropped alone while its health block stood. An explicit null is not a drop.
 */
export function droppedBlocksOf(frame: unknown, parsed: ParsedStatBlocks): { windows: boolean; health: boolean; top25: boolean } {
  const sent = frame as ParsedStatBlocks;
  const health = sent.health != null && parsed.health === undefined;
  return {
    windows: sent.windows != null && parsed.windows === undefined,
    health,
    top25: !health && sent.health?.top25_bps !== undefined && parsed.health?.top25_bps === undefined,
  };
}

export class HomeLaneFeed {
  readonly #redis: RedisCommands;
  readonly #key: string;
  readonly #pollMs: number;
  #listener?: (snapshot: HomeLanesSnapshot) => void;
  #onStale?: (stale: boolean) => void;
  #latest?: { json: string; snapshot: HomeLanesSnapshot };
  /** When the key was last there (ms); stale once it is gone, or unread for `HOME_LANES_FRESH_MS`. */
  #seenAt = Date.now();
  #stale = false;
  #timer?: ReturnType<typeof setTimeout>;
  #stopped = false;

  constructor(redis: RedisCommands, namespace: string, pollMs = 2_000) {
    this.#redis = redis;
    this.#key = homeLanesSnapshotKey(namespace);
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

  #seen(): void {
    this.#seenAt = Date.now();
    this.#setStale(false);
  }

  /** No readable key this poll: stale once none has been read for `HOME_LANES_FRESH_MS` (from start, at first). */
  #age(): void {
    if (Date.now() - this.#seenAt > HOME_LANES_FRESH_MS) this.#setStale(true);
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#listener = undefined;
    this.#onStale = undefined;
  }

  async #poll(): Promise<void> {
    try {
      // GETRANGE bounds the bytes returned even if a malformed writer stored a huge string.
      const json = await this.#redis.execute(["GETRANGE", this.#key, "0", String(HOME_LANES_SNAPSHOT_MAX_BYTES)]);
      if (this.#stopped) return;
      // The key lapsed, or was never written: the publisher has not written for `HOME_LANES_FRESH_MS`.
      if (typeof json !== "string" || !json) return this.#setStale(true);
      if (json !== this.#latest?.json) {
        const result = homeLanesSnapshotSchema.safeParse(JSON.parse(json));
        // An unreadable key counts as no publisher: it ages like a Redis error.
        if (!result.success) return this.#age();
        this.#seen();
        // Newer is a higher revision, or a newer clock (the revision starts over after a Redis flush).
        const latest = this.#latest?.snapshot;
        if (latest && result.data.revision <= latest.revision && result.data.clock_ms <= latest.clock_ms) return;
        this.#latest = { json, snapshot: result.data };
        this.#listener?.(result.data);
        return;
      }
      this.#seen();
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
  /** The read's own order, with the rows a launch displaced from `order`. */
  indexed: HomeLaneOrder;
  order: HomeLaneOrder;
  seq: number;
  loaded: boolean;
  whole: boolean;
  added: Set<number>;
  changed: Set<number>;
  dropped: Set<number>;
  orderChanged: boolean;
  /** Each coin's newest `coin_stats` as it came, and the newest read's numbers for it. A read priced later ends the first. */
  said: Map<number, HomeLaneStat>;
  read: Map<number, HomeLaneStat>;
  /** Launches the discovery stream added before the API's lanes had them: id to launch time. */
  launched: Map<number, number>;
  newestBorn: number;
  listeners: Set<Send>;
  snapshot?: { seq: number; frames: readonly Uint8Array[] };
};

const NO_ORDER: HomeLaneOrder = Object.freeze({ "5m": [], "1h": [], "6h": [], "24h": [] });
/** Past this, ids start over in a fresh snapshot, so they stay small. */
const MAX_ID = 60_000;
/** Pools go 24h first: the board Launches shows. */
const POOL_WINDOWS: readonly HomeWindow[] = HOME_WINDOWS.toReversed();

const keyOf = (coinType: string) => {
  try {
    return normalizeStructTag(coinType);
  } catch {
    return coinType;
  }
};
const shown = (stat: HomeLaneStat) => JSON.stringify([stat.l, stat.m, stat.c, stat.h, stat.p, stat.w, stat.a]);
// Everything but the id and the numbers (JSON drops the undefined keys).
const identity = (coin: HomeLaneCoin) => JSON.stringify({ ...coin, s: undefined, i: undefined });
const sameOrder = (a: HomeLaneOrder, b: HomeLaneOrder) => HOME_WINDOWS.every((window) => a[window].join() === b[window].join());

/** New's or Bonding's own order (`contracts/app-home.ts`), at each coin's newest fill. */
function progressOrder(coins: ReadonlyMap<number, HomeLaneCoin>, compare: typeof compareNewProgress) {
  const position = (id: number) => {
    const coin = coins.get(id)!;
    return { coinType: coin.coin, progressBps: coin.s.p, launchedMs: coin.born };
  };
  return (a: number, b: number) => compare(position(a), position(b));
}

/** A presale past its end and short of its target leaves with the next read, so it holds no seat, and does not stand first in New, until then. */
const holdsSeat = (sale: HomeLaneCoin["r"], nowMs: number) => sale !== undefined && (sale[4] > nowMs || BigInt(sale[0]) >= BigInt(sale[1]));

/**
 * The read's numbers against the stream's. A streamed coin keeps its own and takes from the read only
 * what it lacks, unless the read was priced later (its pool no longer streams): then the read's
 * numbers win, under the stream's checkpoint so a tab's merge still takes them. The read names
 * only the daily move. A read with no price time (`t` is its clock) never wins.
 */
function withRead(current: HomeLaneStat, read: HomeLaneStat, clockMs: number): HomeLaneStat {
  if (current.k === 0) return read;
  if (read.t !== clockMs && read.t > current.t) {
    const w: Partial<Record<HomeWindow, [string | null, number | null]>> = { ...current.w };
    for (const window of HOME_WINDOWS) {
      const volume = read.w[window]?.[0];
      if (volume !== undefined) w[window] = [volume, current.w[window]?.[1] ?? null];
    }
    // The engine reports the same comparison in market.change_24h_bps and windows["24h"].
    // Replace both together, even if this read had no new volume for the day.
    const day = w["24h"];
    if (day && read.c !== null) w["24h"] = [day[0], read.c];
    return { ...current, t: read.t, m: read.m ?? current.m, c: read.c ?? current.c, h: read.h ?? current.h, p: read.p ?? current.p, w, ...lastTrade(current.a, read.a) };
  }
  return { ...current, m: current.m ?? read.m, c: current.c ?? read.c, h: current.h ?? read.h, p: current.p ?? read.p, w: { ...read.w, ...current.w }, ...lastTrade(current.a, read.a) };
}

/**
 * A figure the newest `coin_stats` leaves unknown is the newest read's, as on a row nothing streams for: a message comes
 * every minute, so the stream's own older figure would stand as new for a day.
 */
function withUnknown(stat: HomeLaneStat, said: HomeLaneStat | undefined, read: HomeLaneStat | undefined): HomeLaneStat {
  if (!said || !read) return stat;
  const w: Partial<Record<HomeWindow, [string | null, number | null]>> = { ...stat.w };
  for (const window of HOME_WINDOWS) {
    const [own, now] = [said.w[window], read.w[window]];
    if (own || now) w[window] = [own?.[0] ?? now?.[0] ?? null, own ? own[1] : w[window]?.[1] ?? null];
  }
  return { ...stat, m: said.m ?? read.m, c: said.c ?? read.c, w };
}

/**
 * The app Home's three lanes on one hints process, shared by every tab on them. It holds each lane's
 * coins (from the API's lanes, plus New launches from the discovery stream), merges each coin's
 * newest `coin_stats`, ranks New and Bonding by it, and every `HOME_LANE_FLUSH_MS` sends each changed lane once: the frames are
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
  #droppedBlocks = { windows: 0, health: 0, top25: 0 };
  #droppedLoggedAt = 0;

  constructor(onPools: (pools: readonly string[]) => void, flushMs = HOME_LANE_FLUSH_MS) {
    this.#onPools = onPools;
    this.#flushMs = flushMs;
    const lane = (): Lane => ({
      coins: new Map(), ids: new Map(), next: 0, indexed: NO_ORDER, order: NO_ORDER, seq: 0, loaded: false, whole: false,
      added: new Set(), changed: new Set(), dropped: new Set(), orderChanged: false, said: new Map(), read: new Map(), launched: new Map(), newestBorn: 0, listeners: new Set(),
    });
    this.#lanes = { new: lane(), graduating: lane(), graduated: lane() };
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
    // A coin in no order still shows its numbers: a tab seats a paid one, and a row a launch displaced can come back at the next fill.
    const unplaced = APP_HOME_COLUMNS.flatMap((name) => [...this.#lanes[name].coins.values()]);
    for (const { pool } of unplaced) if (pool && pools.size < HOME_LANE_MAX_POOLS) pools.add(pool);
    return [...pools];
  }

  join(name: AppHomeColumn, send: Send): void {
    const lane = this.#lanes[name];
    if (!lane.listeners.size) {
      this.#rankChanges();
      this.#clean(lane);
    }
    lane.listeners.add(send);
    if (lane.loaded) for (const frame of this.#snapshot(name, lane)) send(frame);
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
    for (const lane of APP_HOME_COLUMNS) this.#lanes[lane].listeners.clear();
    this.#earlyLaunches = undefined;
    this.#bornAtNewest.clear();
  }

  /** The API's lanes: coins keep their ids; new ones are added, gone ones dropped, numbers merged. */
  apply(snapshot: HomeLanesSnapshot): void {
    for (const name of APP_HOME_COLUMNS) this.#applyLane(this.#lanes[name], snapshot.lanes[name], snapshot.clock_ms);
    this.#syncPools();
    const early = this.#earlyLaunches;
    this.#earlyLaunches = undefined;
    if (early) this.launches(early.rows, early.atMs);
  }

  /** A `coin_stats` frame from a held pool: each lane holding the coin takes it when it is newer. */
  stats(frame: unknown): void {
    const parsed = coinStatsFrameSchema.safeParse(frame);
    if (!parsed.success) return;
    this.#countDropped(frame, parsed.data);
    const stat = homeLaneStatOf(parsed.data);
    const key = keyOf(parsed.data.coin);
    for (const name of APP_HOME_COLUMNS) {
      const lane = this.#lanes[name];
      const id = lane.ids.get(key);
      const coin = id === undefined ? undefined : lane.coins.get(id);
      if (!coin) continue;
      const merged = mergeHomeLaneStat(coin.s, stat);
      if (merged.k !== stat.k || merged.t !== stat.t) continue;
      lane.said.set(coin.i, stat);
      this.#setStat(lane, coin, withUnknown(merged, stat, lane.read.get(coin.i)));
    }
  }

  /**
   * Counts a block the reader sent that did not parse (`.catch(undefined)` dropped it), and a health block's
   * `top25_bps` that dropped alone while the block stood; one log line a minute.
   */
  #countDropped(frame: unknown, parsed: ParsedStatBlocks): void {
    const dropped = droppedBlocksOf(frame, parsed);
    if (dropped.windows) this.#droppedBlocks.windows++;
    if (dropped.health) this.#droppedBlocks.health++;
    if (dropped.top25) this.#droppedBlocks.top25++;
    const { windows, health, top25 } = this.#droppedBlocks;
    const now = Date.now();
    if (windows + health + top25 === 0 || now - this.#droppedLoggedAt < 60_000) return;
    this.#droppedLoggedAt = now;
    this.#droppedBlocks = { windows: 0, health: 0, top25: 0 };
    observeMetric("home_lanes.coin_stats.dropped_blocks", { windows, health, top25 });
  }

  /** A curve's `lifecycle` frame: the coin on that pool moves to the stage it reports. */
  lifecycle(pool: string, stage: unknown, checkpoint: number, atMs: number): void {
    for (const name of APP_HOME_COLUMNS) {
      const lane = this.#lanes[name];
      for (const coin of lane.coins.values()) {
        // A stat that names no stage starts from the read's curve stage.
        if (coin.pool === pool && checkpoint > coin.s.k) this.#setStat(lane, coin, advanceHomeLaneStat({ ...coin.s, l: coin.s.l ?? coin.cl ?? null }, typeof stage === "string" ? stage : null, checkpoint, atMs));
      }
    }
  }

  /** The discovery stream's New page: a launch newer than every coin in New joins it at once, at its own fill's place. */
  launches(rows: readonly DiscoveryRow[], atMs: number): void {
    const lane = this.#lanes.new;
    if (!lane.loaded) {
      this.#earlyLaunches = { rows, atMs };
      return;
    }
    let added = false;
    for (const row of rows.toSorted((a, b) => a.createdAtMs - b.createdAtMs)) {
      const key = keyOf(row.coinType);
      if (row.createdAtMs < lane.newestBorn || APP_HOME_COLUMNS.some((name) => this.#lanes[name].ids.has(key))) continue;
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
      for (const send of [...lane.listeners]) for (const frame of frames) send(frame);
    }
  }

  #whole(name: AppHomeColumn, lane: Lane): readonly Uint8Array[] {
    lane.seq++;
    return this.#snapshot(name, lane);
  }

  #delta(name: AppHomeColumn, lane: Lane): readonly Uint8Array[] | null {
    const add = [...lane.added].flatMap((id) => lane.coins.get(id) ?? []);
    const stat = [...lane.changed].filter((id) => !lane.added.has(id)).flatMap((id) => {
      const coin = lane.coins.get(id);
      return coin ? [{ ...coin.s, i: id }] : [];
    });
    try {
      const frames = encodeHomeLaneFrames(name, lane.seq + 1, {
        add, stat, drop: [...lane.dropped], ...(lane.orderChanged ? { order: lane.order } : {}),
      });
      lane.seq += frames.length;
      return frames;
    } catch {
      lane.whole = true;
      return null;
    }
  }

  #applyLane(lane: Lane, membership: HomeLaneMembership, clockMs: number): void {
    if (lane.next + membership.coins.length > MAX_ID) {
      Object.assign(lane, { coins: new Map(), ids: new Map(), next: 0, said: new Map(), read: new Map(), launched: new Map() });
      lane.whole = true;
    }
    if (!lane.loaded) lane.whole = true;
    lane.loaded = true;
    const { ids, byIndex } = this.#merge(lane, membership, clockMs);
    this.#keepLaunches(lane, ids, clockMs);
    lane.ids = ids;
    lane.indexed = Object.fromEntries(HOME_WINDOWS.map((window) => [window, membership.order[window].map((index) => byIndex[index]!)])) as Record<HomeWindow, number[]>;
    this.#rank(lane);
    // A coin the read gives no place (a paid one) leaves the watermark alone: a launch older than it may still be missing here.
    const placed = new Set(HOME_WINDOWS.flatMap((window) => lane.indexed[window]));
    for (const [key, id] of lane.ids) if (placed.has(id)) this.#bornAt(lane, lane.coins.get(id)?.born ?? 0, key);
  }

  /** Moves the watermark up to `born`, and notes `key` as taken there. */
  #bornAt(lane: Lane, born: number, key: string): void {
    if (lane !== this.#lanes.new || born < lane.newestBorn) return;
    if (born > lane.newestBorn) this.#bornAtNewest.clear();
    lane.newestBorn = born;
    this.#bornAtNewest.add(key);
  }

  /** The read's coins under their ids (new ones get the next), marked added or changed. */
  #merge(lane: Lane, membership: HomeLaneMembership, clockMs: number): { ids: Map<string, number>; byIndex: number[] } {
    const ids = new Map<string, number>();
    const byIndex: number[] = [];
    for (const read of membership.coins) {
      const key = keyOf(read.coin);
      const id = lane.ids.get(key) ?? lane.next++;
      const known = lane.coins.get(id);
      const s = known ? withRead(known.s, read.s, clockMs) : read.s;
      if (s.t !== known?.s.t) lane.said.delete(id);
      lane.read.set(id, read.s);
      const coin: HomeLaneCoin = { ...read, i: id, s: withUnknown(s, lane.said.get(id), read.s) };
      if (!known || identity(known) !== identity(coin)) lane.added.add(id);
      else if (shown(known.s) !== shown(coin.s)) lane.changed.add(id);
      lane.coins.set(id, coin);
      lane.launched.delete(id);
      ids.set(key, id);
      byIndex[read.i] = id;
    }
    return { ids, byIndex };
  }

  /** A launch the API's read predates stays until a read after it leaves it out; other missing coins drop. */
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

  #snapshot(name: AppHomeColumn, lane: Lane): readonly Uint8Array[] {
    // One snapshot per seq: a tab that joins later in the tick takes it, and the next delta carries every change since.
    if (lane.snapshot?.seq === lane.seq) return lane.snapshot.frames;
    const frames = encodeHomeLaneFrames(name, lane.seq, { whole: true, add: [...lane.coins.values()], order: lane.order });
    lane.snapshot = { seq: lane.seq, frames };
    return frames;
  }

  #setStat(lane: Lane, coin: HomeLaneCoin, next: HomeLaneStat): void {
    if (next === coin.s) return;
    lane.coins.set(coin.i, { ...coin, s: next });
    if (shown(next) !== shown(coin.s)) lane.changed.add(coin.i);
  }

  /** New and Bonding move with the fills streamed since the last flush. */
  #rankChanges(): void {
    for (const lane of [this.#lanes.new, this.#lanes.graduating]) if (lane.changed.size) this.#rank(lane);
  }

  /** The lane's rows from the read's and the launches since: Graduated in the read's order, New (its open presales first) and Bonding by their newest fill. */
  #rank(lane: Lane): void {
    if (lane === this.#lanes.graduated) return this.#setOrder(lane, lane.indexed);
    const isNew = lane === this.#lanes.new;
    const byFill = progressOrder(lane.coins, isNew ? compareNewProgress : compareBondingProgress);
    const nowMs = Date.now();
    const seated = (id: number) => holdsSeat(lane.coins.get(id)?.r, nowMs);
    const launchedMs = (id: number) => {
      const coin = lane.coins.get(id);
      return coin && !coin.r ? coin.born : null;
    };
    const rowsOf = (ranked: readonly number[]) => isNew ? appHomeNewRows(ranked, seated, launchedMs) : appHomeLaneRows(ranked, seated);
    this.#setOrder(lane, Object.fromEntries(HOME_WINDOWS.map((window) => [
      window, rowsOf([...lane.indexed[window], ...lane.launched.keys()].sort(byFill)),
    ])) as Record<HomeWindow, number[]>);
  }

  #setOrder(lane: Lane, order: HomeLaneOrder): void {
    if (sameOrder(order, lane.order)) return;
    lane.order = order;
    lane.orderChanged = true;
  }

  #drop(lane: Lane, id: number): void {
    lane.coins.delete(id);
    lane.said.delete(id);
    lane.read.delete(id);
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
