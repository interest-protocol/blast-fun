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
 * Live `coin_stats` for the given pools (the Following rows in view, at most the board's cap), through
 * the tab's one market socket. An empty list subscribes to nothing.
 */
export function usePoolStats(pools: readonly string[]): Readonly<{ stats: ReadonlyMap<string, LiveStat>; feedLive: boolean }> {
  const key = pools.join(",");
  const [stats, setStats] = useState<ReadonlyMap<string, LiveStat>>(() => new Map());
  // Until the pools report, the figures are the read's own, which are not held from a stopped feed.
  const [feedLive, setFeedLive] = useState(true);
  // Outlives subscriptions, so a resubscribed pool's frame keeps the holders and progress already carried.
  const latestRef = useRef(new Map<string, LiveStat>());
  useEffect(() => {
    const hub = key ? tabMarketStream() : null;
    if (!hub) return;
    const latest = latestRef.current;
    let timer: number | null = null;
    const report = poolFeed();
    const subscription = hub.subscribe({
      pools: key.split(","),
      expected: null,
      listener: {
        state: () => {},
        pool: (pool, state) => setFeedLive(report(pool, state)),
        stats: (frame) => {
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
  return { stats, feedLive };
}
