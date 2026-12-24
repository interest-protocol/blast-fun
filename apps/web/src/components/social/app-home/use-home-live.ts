"use client";

import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";

import { APP_HOME_COLUMNS, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeLaneView } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { tabMarketStream, type MarketStreamState } from "#web/components/launchpad/market-stream-hub.ts";

import { finishHomeStart } from "#web/lib/live-stream/home-start.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { laneMotion } from "./lane-motion.ts";
import { tickerHintWatch } from "./ticker-hints.ts";
import { offerTickerHints } from "./use-ticker-hint.ts";
import { extendTrail, laneHealth, laneStat, resumedTrail, statKey, type Arrival, type LaneViews, type StreamHealth, type Trail } from "./app-home-live";

export type { Arrival, StreamHealth } from "./app-home-live";

export type HomeLive = Readonly<{
  /** Each followed lane as the relay last sent it (coins, numbers, every window's order). */
  views: LaneViews;
  /** Each coin's live price line (market cap frames, one point per `TRAIL_STEP_MS`). */
  trails: ReadonlyMap<string, Trail>;
  /** The latest batch of arrivals, and its number (each batch glows and sounds once). */
  arrivals: Readonly<{ items: readonly Arrival[]; seq: number }>;
  health: StreamHealth;
  /** The current connection has a fresh source and a complete snapshot for each followed lane. */
  laneReady: boolean;
  /** True while the relay serves no lanes (an older relay, or the lane feed off): Home streams the rows in view on the pool path instead. */
  laneless: boolean;
  /** The relay sends lane order but lacks dated holder counts and covered volume. */
  legacyMetrics: boolean;
}>;

/** Lane frames are applied in one batch per flush, so a burst renders the Home once. */
const FLUSH_MS = 50;

type Flush = Pick<HomeLive, "views" | "trails" | "arrivals" | "legacyMetrics">;
const EMPTY_FLUSH: Flush = { views: {}, trails: new Map(), arrivals: { items: [], seq: 0 }, legacyMetrics: false };

// Only public sparkline points survive a quick trip to another page. The new
// subscription must establish its own membership, readiness, prices and events.
const recentTrails = new WeakMap<QueryClient, ReadonlyMap<string, Trail>>();

/**
 * The app Home's live layer: the shared lane feed for `lanes` (one topic per lane on the tab's market
 * stream; the relay sends each lane whole, then one delta per change at most every `HOME_LANE_FLUSH_MS`). It reports
 * fresh launches, graduations and observed curve milestones from committed lane deltas. Joining the top 20 or moving rank is not an arrival.
 *
 * A relay that serves no lanes says so (`unavailable`, `laneless`): then Home runs `useHomePools`, the
 * per-tab pool path it used before the lane feed. The lanes' last batch of arrivals is cleared then,
 * so coming back to lanes never replays it.
 */
export function useHomeLive(lanes: readonly AppHomeColumn[]): HomeLive {
  const laneKey = APP_HOME_COLUMNS.filter((lane) => lanes.includes(lane)).join(",");
  const [publishedState, setPublishedState] = useState<{ key: string; state: MarketStreamState } | null>(null);
  const laneState = publishedState?.key === laneKey ? publishedState.state : null;
  // Lane readiness belongs to the selected set. Discovery support belongs to
  // the relay and survives a resubscription until the relay tells us otherwise.
  const [laneless, setLaneless] = useState(false);
  const client = useAppQueryClient();
  const [flush, setFlush] = useState<Flush>(EMPTY_FLUSH);
  const [wasLaneless, setWasLaneless] = useState(laneless);
  if (wasLaneless !== laneless) {
    setWasLaneless(laneless);
    if (laneless && flush.arrivals.items.length) setFlush({ ...flush, arrivals: { items: [], seq: flush.arrivals.seq } });
  }
  useEffect(() => {
    const hub = laneKey ? tabMarketStream() : null;
    if (!hub) return;
    const followed = laneKey.split(",") as AppHomeColumn[];
    const views = new Map<AppHomeColumn, HomeLaneView>();
    const previousTrails = recentTrails.get(client);
    const trails = new Map<string, Trail>();
    const collect = laneMotion();
    const watchHints = tickerHintWatch();
    let since = Date.now();
    let generation = new AbortController();
    let pending: Arrival[] = [];
    let trailed = false;
    let legacyMetrics = false;
    let connected = false;
    let published = false;
    let timer: number | null = null;
    const schedule = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (connected && !published && followed.every((lane) => views.has(lane))) {
          published = true;
          setPublishedState({ key: laneKey, state: "live" });
        }
        const items = pending;
        const nextTrails = trailed ? new Map(trails) : null;
        pending = [];
        trailed = false;
        const batch = { views: Object.fromEntries(views), legacyMetrics };
        setFlush((current) => ({
          ...batch,
          trails: nextTrails ?? current.trails,
          arrivals: items.length ? { items, seq: current.arrivals.seq + 1 } : current.arrivals,
        }));
      }, FLUSH_MS);
    };
    const reset = () => {
      generation.abort();
      generation = new AbortController();
      pending = [];
      since = Date.now();
    };
    document.addEventListener("visibilitychange", reset);
    const listener = hub.subscribe({
      pools: [],
      homeLanes: followed,
      expected: null,
      listener: {
        state: (state) => {
          if (state === "unavailable") setLaneless(true);
          if (state === "live" || state === "stale") setLaneless(false);
          if (!connected || state !== "live") reset();
          connected = state === "live";
          if (!connected) {
            // A reconnect must not replay arrivals accumulated before the gap.
            pending = [];
            published = false;
            setPublishedState({ key: laneKey, state });
          } else {
            // A transport can recover before the last lane batch reaches React.
            // Publish readiness and the corresponding figures in the same commit.
            schedule();
          }
        },
        homeLane: (lane, view, datedMetrics, delta) => {
          legacyMetrics = !datedMetrics;
          const before = views.get(lane);
          views.set(lane, view);
          if (!delta) pending = pending.filter(event => event.column !== lane);
          const live = delta && published && connected && !document.hidden;
          const now = Date.now();
          for (const event of collect(lane, before, view, live ? since : null, now)) {
            pending.push({ ...event, signal: generation.signal });
          }
          // The same committed deltas feed the live pill's market events (a bonding mark, a buy rush...).
          const hints = watchHints(lane, before, view, live ? since : null, now);
          if (hints.length) offerTickerHints(hints);
          // Each streamed market cap extends its coin's line (at most one point per step).
          for (const coin of view.coins.values()) {
            const stat = laneStat(coin.s);
            if (!stat) continue;
            const key = statKey(coin.coin);
            const trail = trails.get(key);
            const line = trail ?? resumedTrail(previousTrails?.get(key), stat.atMs, stat.marketCapUsd, now);
            const extended = extendTrail(line, stat.atMs, stat.marketCapUsd);
            if (!extended || extended === trail) continue;
            trails.set(key, extended);
            trailed = true;
          }
          if (pruneTrails(trails, views)) trailed = true;
          schedule();
        },
      },
    });
    // Subscribe first so the hub replays the current snapshot without leaving the lane.
    finishHomeStart();
    return () => {
      generation.abort();
      document.removeEventListener("visibilitychange", reset);
      // Keep at most the last subscribed lanes, even after long-running rank churn.
      const last = new Map<string, Trail>();
      for (const view of views.values()) {
        for (const coin of view.coins.values()) {
          const key = statKey(coin.coin);
          const trail = trails.get(key);
          if (trail) last.set(key, trail);
        }
      }
      if (last.size) recentTrails.set(client, last);
      listener.stop();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [client, laneKey]);
  return { ...flush, health: laneHealth(laneState), laneReady: laneState === "live", laneless };
}

/** Drops the lines of coins no followed lane holds any more, so rank churn never grows the map. */
function pruneTrails(trails: Map<string, Trail>, views: ReadonlyMap<unknown, HomeLaneView>): boolean {
  let held = 0;
  for (const view of views.values()) held += view.coins.size;
  // Each trail belongs to a coin in some lane, so more trails than lane rows means some are orphaned.
  if (trails.size <= held) return false;
  const members = new Set<string>();
  for (const view of views.values()) for (const coin of view.coins.values()) members.add(statKey(coin.coin));
  for (const key of trails.keys()) if (!members.has(key)) trails.delete(key);
  return true;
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
