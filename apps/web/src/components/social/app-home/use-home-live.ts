"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";

import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { DiscoveryMetrics } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { useLiveDiscovery } from "#web/components/launchpad/discovery/discovery-live.ts";
import { tabMarketStream, type MarketStreamState } from "#web/components/launchpad/market-stream-hub.ts";

import {
  advanceLifecycle, extendTrail, launchRowOf, mergeStat, POOL_SET_DELAY_MS, POOL_SET_JITTER_MS, readStage, rowPool, statArrival, statKey, streamHealth,
  type Arrival, type Board, type LiveStat, type StreamHealth, type Trail,
} from "./app-home-live";

export type CurveLive = Readonly<{ metric?: DiscoveryMetrics; progressBps?: number | null }>;

export type { Arrival, StreamHealth } from "./app-home-live";

export type HomeLive = Readonly<{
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
  /** The pools of the rows in view. A change applies after `POOL_SET_DELAY_MS` plus jitter; the first at once. */
  setPools: (pools: readonly string[]) => void;
}>;

/** Stats are applied in one batch per flush, so a burst of frames renders the Home once. */
const FLUSH_MS = 250;
const MAX_LAUNCHES = 20;

type Flush = Readonly<{ stats: ReadonlyMap<string, LiveStat>; trails: ReadonlyMap<string, Trail>; arrivals: Readonly<{ items: readonly Arrival[]; seq: number }> }>;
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

/** The New launches since the first New page this tab saw (that page is the baseline, not arrivals). */
function useLaunches(newPage: ReturnType<typeof useLiveDiscovery>["pages"]["new"], window: HomeWindow) {
  const [state, setState] = useState<{ page: unknown; baseline: ReadonlySet<string> | null; launches: readonly AppHomeCoin[]; fresh: readonly string[] }>(
    { page: null, baseline: null, launches: [], fresh: [] },
  );
  if (newPage && newPage !== state.page && newPage.section.state === "available") {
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
 * The app Home's live layer. It streams `coin_stats` (and curve lifecycle frames) for the pools set
 * with `setPools` (the rows in view); follows the bonding views' New and Graduating pages; and
 * reports each real arrival: a launch after the first New page, a curve crossing 40 %, a migration.
 * Rank churn is not an arrival. `board` is the board as shown, read when a frame lands, to know each
 * coin's column and read state.
 */
export function useHomeLive(enabled: boolean, board: RefObject<Board | null>, homeWindow: HomeWindow): HomeLive {
  const { pages } = useLiveDiscovery(enabled);
  const curves = useMemo(() => {
    const map = new Map<string, CurveLive>();
    for (const page of [pages.new, pages.near_graduation]) {
      if (!page || page.section.state !== "available") continue;
      for (const row of page.section.data.rows) map.set(row.launchId, { metric: page.metrics?.[row.launchId], progressBps: row.progressBps });
    }
    return map;
  }, [pages]);
  const launchState = useLaunches(pages.new, homeWindow);

  const [poolList, setPools] = usePoolSet();
  const [health, setHealth] = useState<StreamHealth>("live");
  const [flush, setFlush] = useState<Flush>(EMPTY_FLUSH);
  const statsRef = useRef(new Map<string, LiveStat>());
  const trailsRef = useRef(new Map<string, Trail>());
  useEffect(() => {
    const hub = enabled && poolList ? tabMarketStream() : null;
    if (!hub) return;
    const stats = statsRef.current;
    const trails = trailsRef.current;
    let pending: Arrival[] = [];
    let trailed = false;
    let timer: number | null = null;
    const pools = new Map<string, MarketStreamState>();
    const schedule = () => {
      timer ??= window.setTimeout(() => {
        timer = null;
        const items = pending;
        const nextTrails = trailed ? new Map(trails) : null;
        pending = [];
        trailed = false;
        setFlush((current) => ({
          stats: new Map(stats),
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
      stats.set(key, next);
      const trail = trails.get(key);
      const extended = extendTrail(trail, next.atMs, next.marketCapUsd);
      if (extended && extended !== trail) {
        trails.set(key, extended);
        trailed = true;
      }
      const column = before ? statArrival(before, next) : null;
      if (column && row && row.column !== column && !(column === "graduating" && row.column === "graduated")) pending.push({ key, column });
      schedule();
    };
    const subscription = hub.subscribe({
      pools: poolList.split(","),
      expected: null,
      // Set only so curve lifecycle frames reach this listener; Home draws no candles.
      migration: () => null,
      listener: {
        // The least ready pool would let one pool the relay cannot serve read as a dropped socket.
        state: () => {},
        pool: (poolKey, state) => {
          pools.set(poolKey, state);
          setHealth(streamHealth(pools.values()));
        },
        stats: (frame) => {
          const key = statKey(frame.coin);
          update(key, rowOf((coin) => statKey(coin.coin_type) === key), mergeStat(stats.get(key), frame));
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
  return { curves, launches: launchState.launches, stats: flush.stats, trails: flush.trails, arrivals: flush.arrivals, health, setPools };
}

const tick = (() => {
  let now = 0;
  let timer: number | null = null;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      timer ??= window.setInterval(() => {
        now = Date.now();
        for (const each of listeners) each();
      }, 1_000);
      return () => {
        listeners.delete(listener);
        if (!listeners.size && timer !== null) {
          window.clearInterval(timer);
          timer = null;
        }
      };
    },
    get: () => now,
  };
})();

/** One shared one-second clock for every age on Home: one timer however many rows tick. */
export function useSecondTick(serverNowMs: number): number {
  const now = useSyncExternalStore(tick.subscribe, tick.get, () => 0);
  return Math.max(now, serverNowMs);
}
