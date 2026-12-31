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
/** One source's newest word on a figure, and when it was true. Null: the source had one and took it back. */
type Word<T> = Readonly<{ value: T | null; at: number }>;
const FIGURES = ["m", "c", "h", "p"] as const;
type Figure = (typeof FIGURES)[number];
type Words = Readonly<{ [Key in Figure]?: Word<NonNullable<HomeLaneStat[Key]>> } & { volume: Partial<Record<HomeWindow, Word<string>>> }>;
/** What a coin's two sources said of it: the read (always there) and, once one came, its messages. A row is worked out from these alone. */
type Heard = Readonly<{ read: HomeLaneStat; reads: Words; stream?: HomeLaneStat; streamed: Words }>;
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
  heard: Map<number, Heard>;
  /** The time (`t`) each coin was last sent with to every tab: an open one can hold no older. */
  told: Map<number, number>;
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

/** The stream sends a coin with trades in the last day a message a minute. Once one is late, a read's volume is the later one, however old its price. */
const STREAM_VOLUME_MS = 90_000;
const NO_WORDS: Words = { volume: {} };

/** A message's figures. One it leaves out, or does not know, says nothing: an older word stands with its own time. */
function streamedBy(known: Words, { t, w, ...stat }: HomeLaneStat): Words {
  const words: { -readonly [Key in keyof Words]: Words[Key] } = { ...known, volume: { ...known.volume } };
  for (const figure of FIGURES) if (stat[figure] !== null) Object.assign(words, { [figure]: { value: stat[figure], at: t } });
  for (const window of HOME_WINDOWS) if (w[window]?.[0] != null) words.volume[window] = { value: w[window][0], at: t };
  return words;
}

/**
 * A read's figures, dated by its price. A volume also ages with the clock, while no price moves. One priced before the read held says
 * nothing, and one with no price time (`t` is its clock) is older than any other. A figure a read gave and the next
 * one no longer knows is taken back; one no read ever gave is nothing to take back.
 */
function readBy(known: Words, read: HomeLaneStat, clockMs: number): Words {
  const at = read.t === clockMs ? 0 : read.t;
  const words: { -readonly [Key in keyof Words]: Words[Key] } = { ...known, volume: { ...known.volume } };
  for (const figure of FIGURES) {
    const [held, value] = [known[figure], read[figure]];
    if (value === null ? held : at >= (held?.at ?? 0)) Object.assign(words, { [figure]: { value, at: value === null ? held!.at : at } });
  }
  for (const window of HOME_WINDOWS) if (read.w[window]) words.volume[window] = { value: read.w[window][0], at: Math.max(at, known.volume[window]?.at ?? 0, clockMs - STREAM_VOLUME_MS) };
  return words;
}

/** The later word. At the same moment the stream's stands. */
const later = <T>(streamed: Word<T> | undefined, read: Word<T> | undefined) => read && (!streamed || read.at > streamed.at) ? read : streamed;

/**
 * A coin's numbers: each figure is the later of what the stream and the read last said of it, so the order they came
 * in does not matter, and a tab that joins gets what an open one shows. They stand under the stream's checkpoint, so a
 * tab's merge takes them. The read names only the daily move.
 */
function heardStat({ read, reads, stream, streamed }: Heard): HomeLaneStat {
  if (!stream) return read;
  const [m, c, h, p] = [later(streamed.m, reads.m), later(streamed.c, reads.c), later(streamed.h, reads.h), later(streamed.p, reads.p)];
  const w: Partial<Record<HomeWindow, [string | null, number | null]>> = {};
  for (const window of HOME_WINDOWS) {
    const volume = later(streamed.volume[window], reads.volume[window]);
    if (volume || stream.w[window]) w[window] = [volume?.value ?? null, stream.w[window]?.[1] ?? null];
  }
  // The engine reports the same comparison in market.change_24h_bps and windows["24h"]: both are the read's, or neither.
  if (w["24h"] && c && c === reads.c) w["24h"] = [w["24h"][0], c.value];
  return {
    ...stream, t: Math.max(stream.t, ...[m, c, h, p].map((word) => word?.at ?? 0)),
    m: m?.value ?? null, c: c?.value ?? null, h: h?.value ?? null, p: stream.l === "migration_ready" || stream.l === "migrated" ? 10_000 : p?.value ?? null,
    w, ...lastTrade(stream.a, read.a),
  };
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
      added: new Set(), changed: new Set(), dropped: new Set(), orderChanged: false, heard: new Map(), told: new Map(), launched: new Map(), newestBorn: 0, listeners: new Set(),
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
      const heard = lane.heard.get(coin.i)!;
      const stream = mergeHomeLaneStat(heard.stream, stat);
      // An older message changes nothing.
      if (stream.k !== stat.k || stream.t !== stat.t) continue;
      this.#hear(lane, coin, { ...heard, stream, streamed: streamedBy(heard.streamed, stat) });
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
        if (coin.pool !== pool || checkpoint <= coin.s.k) continue;
        const heard = lane.heard.get(coin.i)!;
        const from = heard.stream ?? { ...heard.read, k: 0, t: 0, w: {} };
        const stream = advanceHomeLaneStat({ ...from, l: from.l ?? coin.cl ?? null }, typeof stage === "string" ? stage : null, checkpoint, atMs);
        if (stream.k === checkpoint) this.#hear(lane, coin, { ...heard, stream });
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
      lane.heard.set(coin.i, { read: coin.s, reads: readBy(NO_WORDS, coin.s, atMs), streamed: NO_WORDS });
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
    for (const { i, s } of lane.coins.values()) lane.told.set(i, s.t);
    return this.#snapshot(name, lane);
  }

  #delta(name: AppHomeColumn, lane: Lane): readonly Uint8Array[] | null {
    const add = [...lane.added].flatMap((id) => lane.coins.get(id) ?? []);
    const stat = [...lane.changed].filter((id) => !lane.added.has(id)).flatMap((id) => {
      const coin = lane.coins.get(id);
      return coin ? [{ ...coin.s, i: id }] : [];
    });
    for (const { i, s } of add) lane.told.set(i, s.t);
    for (const { i, t } of stat) lane.told.set(i, t);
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
      Object.assign(lane, { coins: new Map(), ids: new Map(), next: 0, heard: new Map(), told: new Map(), launched: new Map() });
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
      const heard: Heard = { streamed: NO_WORDS, ...lane.heard.get(id), read: read.s, reads: readBy(lane.heard.get(id)?.reads ?? NO_WORDS, read.s, clockMs) };
      const coin: HomeLaneCoin = { ...read, i: id, s: heardStat(heard) };
      // A tab's merge keeps a figure its newer numbers lack, so a coin that lost one goes out whole.
      if (!known || identity(known) !== identity(coin) || FIGURES.some((figure) => known.s[figure] !== null && coin.s[figure] === null)) lane.added.add(id);
      else if (shown(known.s) !== shown(coin.s) || this.#losesOnTabs(lane, coin, read.s)) lane.changed.add(id);
      lane.heard.set(id, heard);
      lane.coins.set(id, coin);
      lane.launched.delete(id);
      ids.set(key, id);
      byIndex[read.i] = id;
    }
    return { ids, byIndex };
  }

  /** A tab makes this read too. Where it is older than what stands here, yet newer than the time the tab was told, the tab would take it. */
  #losesOnTabs(lane: Lane, { i, s }: HomeLaneCoin, read: HomeLaneStat): boolean {
    return s.k !== 0 && read.t < s.t && read.t > (lane.told.get(i) ?? 0) && ((read.m ?? s.m) !== s.m || (read.c ?? s.c) !== s.c);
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

  #hear(lane: Lane, coin: HomeLaneCoin, heard: Heard): void {
    const next = heardStat(heard);
    lane.heard.set(coin.i, heard);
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
    lane.heard.delete(id);
    lane.told.delete(id);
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
