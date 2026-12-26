"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import { APP_HOME_COLUMNS, APP_HOME_COLUMN_ROWS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { DiscoveryMetrics } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { useLiveDiscovery } from "#web/components/launchpad/discovery/discovery-live.ts";
import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";

import {
  advanceLifecycle, extendTrail, launchRowOf, mergeStat, POOL_SET_DELAY_MS, POOL_SET_JITTER_MS, readStage, rowPool, statArrival, statKey, trackPoolFeed,
  type Arrival, type Board, type LiveStat, type PoolCoverage, type StreamHealth, type Trail,
} from "./app-home-live";

export type CurveLive = Readonly<{ metric?: DiscoveryMetrics }>;

export type HomePools = Readonly<{
  /** Live figures per launch from the bonding views' stream pages. */
  curves: ReadonlyMap<string, CurveLive>;
  /** Launches the stream's New page brought since the Home opened, newest first, as rows. */
  launches: readonly AppHomeCoin[];
  stats: ReadonlyMap<string, LiveStat>;
  /** Each coin's live price line (market cap frames, one point per `TRAIL_STEP_MS`). */
  trails: ReadonlyMap<string, Trail>;
  /** The latest batch of arrivals, and its number (each batch glows and sounds once). */
  arrivals: Readonly<{ items: readonly Arrival[]; seq: number }>;
  health: StreamHealth;
  poolReady: boolean;
  limited: boolean;
  livePools: ReadonlySet<string>;
  trackedPools: string;
  /** The pools of the rows in view. A change applies after `POOL_SET_DELAY_MS` plus jitter; the first at once. */
  setPools: (pools: readonly string[]) => void;
}>;

/** Stats are applied in one batch per flush, so a burst of frames renders the Home once. */
const FLUSH_MS = 50;
const MAX_LAUNCHES = 20;
const MAX_RETAINED_COINS = APP_HOME_COLUMNS.length * APP_HOME_COLUMN_ROWS;

const NO_LIVE_POOLS: ReadonlySet<string> = new Set();
type Flush = Readonly<{
  status?: PoolCoverage & { list: string };
  stats: ReadonlyMap<string, LiveStat>;
  trails: ReadonlyMap<string, Trail>;
  arrivals: Readonly<{ items: readonly Arrival[]; seq: number }>;
}>;
const EMPTY_FLUSH: Flush = { stats: new Map(), trails: new Map(), arrivals: { items: [], seq: 0 } };

/**
 * The pools to stream, changed at most once per delay: a launch moves rows in every open tab, and
 * the jitter spreads their `set`s. The first set applies at once.
 */
function usePoolSet(): readonly [string, (pools: readonly string[]) => void] {
  const [applied, setApplied] = useState("");
  const state = useRef<{ applied: string; wanted: string; timer: number | null }>({ applied: "", wanted: "", timer: null });
  const setPools = useCallback((pools: readonly string[]) => {
    const current = state.current;
    current.wanted = pools.join(",");
    if (current.timer !== null) return;
    if (current.wanted === current.applied) return;
    const apply = () => {
      current.timer = null;
      current.applied = current.wanted;
      setApplied(current.wanted);
    };
    if (current.applied === "") return apply();
    current.timer = window.setTimeout(apply, POOL_SET_DELAY_MS + Math.random() * POOL_SET_JITTER_MS);
  }, []);
  useEffect(() => {
    const current = state.current;
    return () => {
      if (current.timer !== null) window.clearTimeout(current.timer);
      current.timer = null;
    };
  }, []);
  return [applied, setPools];
}

type Launches = Readonly<{ page: unknown; baseline: ReadonlySet<string> | null; launches: readonly AppHomeCoin[]; fresh: readonly string[] }>;
const NO_LAUNCHES: Launches = { page: null, baseline: null, launches: [], fresh: [] };

/** The New launches since the first New page this tab saw while on (that page is the baseline, not arrivals). */
function useLaunches(newPage: ReturnType<typeof useLiveDiscovery>["pages"]["new"], window: HomeWindow, enabled: boolean) {
  const [state, setState] = useState<Launches>(NO_LAUNCHES);
  if (!enabled) {
    if (state !== NO_LAUNCHES) setState(NO_LAUNCHES);
  } else if (newPage && newPage !== state.page && newPage.section.state === "available") {
    const rows = newPage.section.data.rows;
    if (state.baseline === null) setState({ page: newPage, baseline: new Set(rows.map((row) => row.launchId)), launches: [], fresh: [] });
    else {
      const known = new Set(state.launches.map((coin) => coin.launch_id));
      // The page's checkpoint time: render stays pure, and the row's activity window starts at the launch's page.
      const nowMs = newPage.section.provenance?.timestampMs ?? 0;
      const added = rows.filter((row) => !state.baseline!.has(row.launchId) && !known.has(row.launchId))
        .map((row) => launchRowOf(row, window, nowMs)).filter((coin) => coin !== null);
      setState({ page: newPage, baseline: state.baseline, launches: [...added, ...state.launches].slice(0, MAX_LAUNCHES), fresh: added.map((coin) => statKey(coin.coin_type)) });
    }
  }
  return state;
}

/**
 * Subscribe to stats for the pools in view. Basic lane feeds use these stats for dated holder and
 * volume observations. Without a lane feed, also follow the bonding pages and report launches,
 * and migrations. `board` supplies each coin's current lane when a frame lands.
 * Disabling the fallback clears its cues. Committed measurements can outlive the subscription.
 */
export function useHomePools(enabled: boolean, board: RefObject<Board | null>, homeWindow: HomeWindow, discoverLaunches: boolean): HomePools {
  const { pages } = useLiveDiscovery(enabled && discoverLaunches);
  const curves = useMemo(() => {
    const map = new Map<string, CurveLive>();
    // Discovery progress is undated. Use the same indexed row and pool stat for stage and display.
    for (const page of [pages.new, pages.near_graduation]) {
      if (!page || page.section.state !== "available") continue;
      for (const row of page.section.data.rows) map.set(row.launchId, { metric: page.metrics?.[row.launchId] });
    }
    return map;
  }, [pages]);
  const launchState = useLaunches(pages.new, homeWindow, enabled && discoverLaunches);

  const [poolList, setPools] = usePoolSet();
  const [flush, setFlush] = useState<Flush>(EMPTY_FLUSH);
  const currentStatus = enabled && flush.status?.list === poolList ? flush.status : null;
  const statsRef = useRef(new Map<string, LiveStat>());
  const trailsRef = useRef(new Map<string, Trail>());
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (wasEnabled !== enabled) {
    setWasEnabled(enabled);
    if (!enabled) {
      setFlush({ ...EMPTY_FLUSH, stats: flush.stats });
    }
  }
  useEffect(() => {
    const hub = enabled && poolList ? tabMarketStream() : null;
    if (!hub) return;
    const stats = statsRef.current;
    const trails = trailsRef.current;
    let pending: Arrival[] = [];
    let trailed = false;
    let timer: number | null = null;
    const requested = poolList.split(",");
    const feed = trackPoolFeed(requested);
    const report = (coverage: PoolCoverage) => {
      const status = { list: poolList, ...coverage };
      setFlush((current) => ({ ...current, status }));
    };
    const schedule = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        const items = pending;
        const nextTrails = trailed ? new Map(trails) : null;
        pending = [];
        trailed = false;
        const status = { list: poolList, ...feed.publish() };
        const accepted = new Map(stats);
        setFlush((current) => ({
          stats: accepted, status,
          trails: nextTrails ?? current.trails,
          arrivals: items.length ? { items, seq: current.arrivals.seq + 1 } : current.arrivals,
        }));
      }, FLUSH_MS);
    };
    const rowOf = (match: (coin: AppHomeCoin) => boolean): Readonly<{ coin: AppHomeCoin; column: AppHomeColumn }> | null => {
      const shown = board.current;
      if (!shown) return null;
      for (const column of ["new", "graduating", "graduated"] as const) {
        const coin = shown[column].find(match);
        if (coin) return { coin, column };
      }
      return null;
    };
    const update = (key: string, row: Readonly<{ coin: AppHomeCoin; column: AppHomeColumn }> | null, next: LiveStat) => {
      const before = stats.get(key) ?? (row ? readStage(row.coin) : null);
      stats.delete(key);
      stats.set(key, next);
      if (stats.size > MAX_RETAINED_COINS) {
        const oldest = stats.keys().next().value;
        if (oldest !== undefined) {
          stats.delete(oldest);
          trails.delete(oldest);
        }
      }
      const trail = trails.get(key);
      const extended = extendTrail(trail, next.atMs, next.marketCapUsd);
      if (extended && extended !== trail) {
        trails.set(key, extended);
        trailed = true;
      }
      const column = before ? statArrival(before, next) : null;
      if (column && row && row.column !== column) pending.push({ key, column });
      schedule();
    };
    const subscription = hub.subscribe({
      pools: requested,
      expected: null,
      // Set only so curve lifecycle frames reach this listener; Home draws no candles.
      migration: () => null,
      listener: {
        // The least ready pool would let one pool the relay cannot serve read as a dropped socket.
        state: () => {},
        pool: (poolKey, state) => report(feed.pool(poolKey, state)),
        fence: (poolKey, checkpoint, detail) => report(feed.fence(poolKey, checkpoint, detail.priceMissing)),
        stats: (frame) => {
          const key = statKey(frame.coin);
          const previous = stats.get(key);
          const next = mergeStat(previous, frame);
          if (next === previous) return;
          feed.observe(frame);
          update(key, rowOf((coin) => statKey(coin.coin_type) === key), next);
        },
        frame: (frame) => {
          if (frame.type !== "lifecycle" || frame.historical || !frame.poolKey.startsWith("blast_curve:")) return;
          const row = rowOf((coin) => rowPool(coin) === frame.poolKey);
          if (!row) return;
          const key = statKey(row.coin.coin_type);
          update(key, row, advanceLifecycle(stats.get(key), readStage(row.coin).lifecycle, frame.checkpoint, frame.timestampMs));
        },
      },
    });
    return () => {
      subscription.stop();
      if (timer !== null) window.clearTimeout(timer);
      const accepted = timer !== null ? new Map(stats) : null;
      setFlush((current) => ({ ...current, stats: accepted ?? current.stats, status: undefined }));
    };
  }, [enabled, poolList, board]);

  // A launch is an arrival in New once, in its own batch.
  const [launchSeen, setLaunchSeen] = useState<readonly string[]>([]);
  if (launchState.fresh !== launchSeen) {
    setLaunchSeen(launchState.fresh);
    if (launchState.fresh.length) {
      const items = launchState.fresh.map((key) => ({ key, column: "new" as const }));
      setFlush((current) => ({ ...current, arrivals: { items, seq: current.arrivals.seq + 1 } }));
    }
  }
  return { curves, launches: launchState.launches, stats: flush.stats, trails: flush.trails, arrivals: flush.arrivals,
    health: currentStatus?.health ?? "live", poolReady: currentStatus?.ready ?? false, limited: currentStatus?.limited ?? false,
    livePools: currentStatus?.livePools ?? NO_LIVE_POOLS, trackedPools: enabled ? poolList : "", setPools };
}
