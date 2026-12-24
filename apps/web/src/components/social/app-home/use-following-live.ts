"use client";

import { useEffect, useRef, useState } from "react";

import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";

import { mergeStat, statKey, streamHealth, type LiveStat } from "./app-home-live";
import type { MarketStreamState } from "#web/components/launchpad/market-stream-hub.ts";

/** Frames are applied in one batch per flush, as on the board. */
const FLUSH_MS = 250;

/**
 * Whether the Following rows' feed is live, from each pool's own state: one pool the relay cannot
 * serve is not a stopped feed (the summary state is the least ready pool, which would mark every
 * row "old"). Returns the feed's liveness after each pool report.
 */
export function poolFeed(): (pool: string, state: MarketStreamState) => boolean {
  const pools = new Map<string, MarketStreamState>();
  return (pool, state) => {
    pools.set(pool, state);
    return streamHealth(pools.values()) === "live";
  };
}

/**
 * Whether a row's figures are current: its own pool reports "live". A pool that is recovering, stale,
 * reconnecting or paused keeps its last figures on screen, so they read "old" until it is live again.
 * A row with no pool, or a pool that has not reported yet, shows the read's own figures, never held ones.
 */
export function poolLive(states: ReadonlyMap<string, MarketStreamState>, pool: string | null): boolean {
  if (pool === null) return true;
  return (states.get(pool) ?? "live") === "live";
}

/**
 * The pools whose newest trade has no price in dollars, after each word on one: its fence's, or its figures'. A new
 * listener can get figures older than the fence, which then knows better. A quiet pool sends none: its price is the read's.
 */
export function unpricedPools(): (pool: string, checkpoint: number, priced: boolean) => ReadonlySet<string> {
  const heard = new Map<string, number>();
  let unpriced: ReadonlySet<string> = new Set();
  return (pool, checkpoint, priced) => {
    if (checkpoint < (heard.get(pool) ?? 0)) return unpriced;
    heard.set(pool, checkpoint);
    if (unpriced.has(pool) !== priced) return unpriced;
    const next = new Set(unpriced);
    if (priced) next.delete(pool);
    else next.add(pool);
    unpriced = next;
    return unpriced;
  };
}

/**
 * Live `coin_stats` for the given pools (the Trending or Following rows in view), through
 * the tab's one market socket. An empty list subscribes to nothing.
 */
export function usePoolStats(pools: readonly string[]): Readonly<{
  stats: ReadonlyMap<string, LiveStat>;
  /** The feed as a whole (`poolFeed`), for a list-wide signal. */
  feedLive: boolean;
  /** Each pool's own state, for its rows' "old" (`poolLive`). */
  poolStates: ReadonlyMap<string, MarketStreamState>;
  /** The pools whose price is live: each says so itself, and its newest trade has one. */
  priced: ReadonlySet<string>;
}> {
  const key = pools.join(",");
  const [stats, setStats] = useState<ReadonlyMap<string, LiveStat>>(() => new Map());
  // Until the pools report, the figures are the read's own, which are not held from a stopped feed.
  const [feedLive, setFeedLive] = useState(true);
  const [poolStates, setPoolStates] = useState<ReadonlyMap<string, MarketStreamState>>(() => new Map());
  const [unpriced, setUnpriced] = useState<ReadonlySet<string>>(() => new Set());
  // Outlives subscriptions, so a resubscribed pool's frame keeps the holders and progress already carried.
  const latestRef = useRef(new Map<string, LiveStat>());
  useEffect(() => {
    const hub = key ? tabMarketStream() : null;
    if (!hub) return;
    const latest = latestRef.current;
    let timer: number | null = null;
    const report = poolFeed();
    const hear = unpricedPools();
    const subscription = hub.subscribe({
      pools: key.split(","),
      expected: null,
      listener: {
        state: () => {},
        pool: (pool, state) => {
          setFeedLive(report(pool, state));
          setPoolStates((current) => current.get(pool) === state ? current : new Map(current).set(pool, state));
        },
        fence: (pool, checkpoint, { priceMissing }) => setUnpriced(hear(pool, checkpoint, !priceMissing)),
        stats: (frame) => {
          // Without a market cap in dollars the row keeps the last one (`mergeStat`). A frame without market figures says nothing.
          const cap = frame.market === null ? null : frame.market?.market_cap_usd;
          if (cap !== undefined) setUnpriced(hear(frame.pool_key, frame.checkpoint, Number(cap) > 0));
          const at = statKey(frame.coin);
          latest.set(at, mergeStat(latest.get(at), frame));
          if (timer === null) timer = window.setTimeout(() => {
            timer = null;
            const batch = [...latest];
            setStats((current) => {
              const next = new Map(current);
              // A resubscribed pool's first frame never steps a coin back past one already shown.
              for (const [coin, stat] of batch) if ((next.get(coin)?.checkpoint ?? -1) <= stat.checkpoint) next.set(coin, stat);
              return next;
            });
          }, FLUSH_MS);
        },
      },
    });
    return () => {
      subscription.stop();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [key]);
  const priced = new Set(pools.filter((pool) => poolStates.get(pool) === "live" && !unpriced.has(pool)));
  return { stats, feedLive, poolStates, priced };
}
