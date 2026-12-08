import { useEffect, useState } from "react";

import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";

import { coinKey, tabMarketStream, type MarketStreamListener, type MarketStreamState } from "../market-stream-hub.ts";

/** A coin's header numbers from its latest `coin_stats` frame; each is null when the frame leaves it out. */
export type LiveCoinStats = Readonly<{
  poolKey: string;
  checkpoint: number;
  lifecycle: string | null;
  holders: number | null;
  fdvUsd: string | null;
  /**
   * The frame's `volume_24h`: the one 24h volume Home shows too (curve tape trades plus DEX swaps,
   * whole minutes). Null when the frame has none; `window_24h` is the tape alone and never stands in.
   */
  volumeUsd: string | null;
  /** False when `volumeUsd` is a partial sum (an unpriced trade, or coverage short of the window): its label says it is a priced subtotal. */
  volumeComplete: boolean;
  /** The market cap's move over 24 hours, in basis points. */
  changeBps: number | null;
}>;

const DECIMAL = /^-?\d+(\.\d+)?$/;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : null;
}

function decimal(value: unknown): string | null {
  return typeof value === "string" && value.length <= 80 && DECIMAL.test(value) ? value : null;
}

/** A whole number the frame sends as text, such as `"-2124"`. */
function signed(value: unknown): number | null {
  return typeof value === "string" && /^-?\d{1,12}$/.test(value) ? Number(value) : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** The figures of a `coin_stats` frame (protocol.md section 4); null when it is not one. */
export function liveCoinStats(value: unknown): LiveCoinStats | null {
  const frame = record(value);
  const checkpoint = count(frame?.checkpoint);
  if (!frame || frame.type !== "coin_stats" || typeof frame.pool_key !== "string" || checkpoint === null) return null;
  const volume = record(frame.volume_24h);
  return {
    poolKey: frame.pool_key,
    checkpoint,
    lifecycle: typeof frame.lifecycle === "string" ? frame.lifecycle : null,
    holders: count(frame.holders),
    fdvUsd: decimal(record(frame.market)?.fdv_usd),
    volumeUsd: decimal(volume?.usd),
    volumeComplete: volume?.usd_complete !== false,
    changeBps: signed(record(frame.market)?.change_24h_bps),
  };
}

/** `next` unless `current` is newer: stats are state, the newest checkpoint wins. */
export function newerStats(current: LiveCoinStats | null, next: LiveCoinStats): LiveCoinStats {
  return current && current.checkpoint > next.checkpoint ? current : next;
}

/** Stats newer than a server read answered at `checkpoint`; null keeps the read. */
export function statsAfterRead(stats: LiveCoinStats | null, checkpoint: number | null): LiveCoinStats | null {
  return stats && (checkpoint === null || stats.checkpoint > checkpoint) ? stats : null;
}

export type LiveCoin = Readonly<{
  stats: LiveCoinStats | null;
  /** The stream is live on the chart's pool: its lists need no timer. */
  live: boolean;
  /**
   * The stream has not yet settled on the chart's pool, so its first stats may yet arrive. It ends
   * on the pool's first answer other than connecting, recovering (the relay still fencing the pool)
   * or paused (a tab opened in the background), or JOIN_HOLD_MS after the tab is shown, and never
   * comes back: a later reconnect keeps what is shown rather than holding the slot again on every retry.
   */
  joining: boolean;
}>;

const IDLE: LiveCoin = { stats: null, live: false, joining: false };
const JOINING: LiveCoin = { stats: null, live: false, joining: true };
const JOINING_STATES: ReadonlySet<MarketStreamState> = new Set(["connecting", "recovering", "paused"]);
/** Ours: the longest the 24h move keeps its place for a stream's first answer. A first join normally settles within a second or two. */
export const JOIN_HOLD_MS = 5_000;

/**
 * One coin's live header: joins the tab's market stream for `pools` (the screen's own pools, so the
 * stream does not widen) and keeps the latest `coin_stats` and the state of `pool` (the chart's pool,
 * first of `pools` by default). `stats` arrives once the hub relays `coin_stats` frames; until then
 * the screen keeps its read.
 */
export function useLiveCoin(request: Readonly<{
  coin: string | null;
  pools: readonly string[];
  pool?: string;
  expected: ExpectedDeployment | null;
  enabled: boolean;
}>): LiveCoin {
  const { coin, expected, enabled } = request;
  const poolList = request.pools.join(",");
  const watched = request.pool ?? request.pools[0];
  const [shown, setShown] = useState<Readonly<{ key: string; value: LiveCoin }> | null>(null);
  const key = `${coin}:${poolList}:${watched}:${expected?.network}:${expected?.deployment}`;
  useEffect(() => {
    const hub = enabled && coin && poolList ? tabMarketStream() : null;
    if (!hub || !coin) return;
    let state: MarketStreamState | null = null;
    let stats: LiveCoinStats | null = null;
    let settled = false;
    // A pool that never settles (a relay that keeps failing its first snapshot, or never answers)
    // stops holding JOIN_HOLD_MS after the tab is shown: a coin opened in a background tab still
    // keeps its place for its first stats.
    let timer: number | undefined;
    const publish = () => setShown({ key, value: { stats, live: state === "live", joining: !settled } });
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        // Only a hidden tab waits; a shown tab that went offline (also paused) stops holding.
        if (settled || document.visibilityState === "hidden") return;
        settled = true;
        publish();
      }, JOIN_HOLD_MS);
    };
    arm();
    // Shown again (from a background tab, offline or not): the trader now sees the slot, so the hold restarts.
    const shown = () => {
      if (document.visibilityState === "visible" && !settled) arm();
    };
    document.addEventListener("visibilitychange", shown);
    const expectedCoin = coinKey(coin);
    const listener: MarketStreamListener = {
      state: () => {},
      // One pool's state: the other pool may recover or wait for a slot without the header saying so.
      pool: (poolKey, next) => {
        if (poolKey !== watched || next === state) return;
        state = next;
        if (!JOINING_STATES.has(next)) settled = true;
        publish();
      },
      stats: (frame) => {
        if (!expectedCoin || coinKey(frame.coin) !== expectedCoin) return;
        const next = liveCoinStats(frame);
        if (!next) return;
        stats = newerStats(stats, next);
        publish();
      },
    };
    const subscription = hub.subscribe({ pools: poolList.split(","), expected, coin, listener });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
      subscription.stop();
    };
    // `expected` is keyed by its network and deployment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  // No stream in this runtime (no WebSocket): nothing will arrive, so nothing is held.
  if (!enabled || !coin || !poolList || typeof WebSocket === "undefined") return IDLE;
  return shown?.key === key ? shown.value : JOINING;
}
