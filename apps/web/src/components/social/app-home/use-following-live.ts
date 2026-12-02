"use client";

import { useEffect, useRef, useState } from "react";

import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";

import { mergeStat, statKey, type LiveStat } from "./app-home-live";

/** Frames are applied in one batch per flush, as on the board. */
const FLUSH_MS = 250;

/**
 * Live `coin_stats` for the given pools (the Following rows in view, at most the board's cap), through
 * the tab's one market socket. An empty list subscribes to nothing.
 */
export function usePoolStats(pools: readonly string[]): ReadonlyMap<string, LiveStat> {
  const key = pools.join(",");
  const [stats, setStats] = useState<ReadonlyMap<string, LiveStat>>(() => new Map());
  // Outlives subscriptions, so a resubscribed pool's frame keeps the holders and progress already carried.
  const latestRef = useRef(new Map<string, LiveStat>());
  useEffect(() => {
    const hub = key ? tabMarketStream() : null;
    if (!hub) return;
    const latest = latestRef.current;
    let timer: number | null = null;
    const subscription = hub.subscribe({
      pools: key.split(","),
      expected: null,
      listener: {
        state: () => {},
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
  return stats;
}
