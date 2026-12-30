import { useEffect, useState } from "react";

import { COIN_SWAP_TAPE_LIMIT } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { isExecution } from "#web/components/launchpad/chart/chart-live-model.ts";
import { cursorCheckpoint, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { atBatchEnd } from "#web/components/launchpad/paced-source.ts";
import type { PressureTrade } from "./coin-market-facts.ts";

export type TradeListener = Readonly<{
  /** `trade` was given every trade of the coin after this checkpoint, up to now; null while that is not so. */
  from: (checkpoint: number | null) => void;
  trade: (cursor: string, trade: PressureTrade) => void;
}>;

/**
 * Every trade of a coin, and from where on none is missing. A launch's (`pools` null) come from its own pools, on the
 * stream the page already has: `observe` never opens or widens one. A listed coin may have more pools than a page
 * streams, so its trades come from the coin's one tape, which the page's trade list already holds. `pools` are the ones
 * its candles count.
 */
export function followTrades(coinType: string, pools: readonly string[] | null, listener: TradeListener): () => void {
  const hub = tabMarketStream();
  if (!hub) return () => {};
  if (pools === null) {
    return hub.observe(coinType, {
      live: (_live, _pools, _late, from = null) => listener.from(from),
      trade: ({ checkpoint, trade }) => {
        const { cursor, timestampMs, side, volumeUsd } = trade;
        if (isExecution(trade)) listener.trade(cursor, { checkpoint, timestampMs, side, usd: volumeUsd === null ? null : Number(volumeUsd) });
      },
    });
  }
  const counted = new Set(pools);
  let live = false;
  let from: number | null = null;
  /** Nothing up to here is missing after `from`. */
  let told = -1;
  const tell = () => listener.from(live ? from : null);
  return hub.subscribe({
    pools: [], swapCoin: coinType, expected: null,
    listener: {
      state: (state) => {
        live = state === "live";
        tell();
      },
      coinTape: (swaps, _fresh, { fromCheckpoint, throughCheckpoint }) => {
        const [newest] = swaps;
        // A full tape has let go of what came before its oldest swap, in that one's checkpoint too.
        const since = swaps.length < COIN_SWAP_TAPE_LIMIT ? fromCheckpoint - 1 : cursorCheckpoint(swaps.at(-1)!.cursor)!;
        // It holds the last trades, so it goes on from what was told unless more were made since than it can hold.
        from = from !== null && since < told ? Math.min(from, since) : since;
        told = Math.max(told, throughCheckpoint, newest ? cursorCheckpoint(newest.cursor)! : -1);
        for (const { cursor, venue, pool_id, timestamp_ms, side, usd_value } of swaps) {
          if (counted.has(`${venue}:${pool_id}`)) listener.trade(cursor, { checkpoint: cursorCheckpoint(cursor)!, timestampMs: timestamp_ms, side, usd: usd_value === null ? null : Number(usd_value) });
        }
        tell();
      },
    },
  }).stop;
}

/** How long a trade is kept: every read that still stands without the stream is newer. */
export const HEARD_FOR_MS = 10 * 60_000;

export type Heard = Readonly<{
  trades: ReadonlyMap<string, PressureTrade>;
  /** `trades` holds every trade after this checkpoint, up to now; null while the stream cannot say so. */
  from: number | null;
  /** The checkpoint the stream last began at. What was made before it, and after a read, only another read can say. */
  gap: number | null;
}>;
export const NOTHING_HEARD: Heard = { trades: new Map(), from: null, gap: null };

/** The coin's trades since the page opened. */
export function useHeardTrades(coinType: string | null, pools: readonly string[] | null): Heard {
  const key = pools?.join(",") ?? null;
  const [store, setStore] = useState({ coinType, key, heard: NOTHING_HEARD });
  if (store.coinType !== coinType || store.key !== key) setStore({ coinType, key, heard: NOTHING_HEARD });
  useEffect(() => {
    if (!coinType) return;
    const trades = new Map<string, PressureTrade>();
    let gap: number | null = null;
    let dropped = -1;
    let frame = 0;
    const changed = () => {
      frame = 0;
      setStore({ coinType, key, heard: { trades: new Map(trades), from: gap === null ? null : Math.max(gap, dropped), gap } });
    };
    const stop = followTrades(coinType, key === null ? null : key.split(","), {
      from: (checkpoint) => {
        if (checkpoint === gap) return;
        gap = checkpoint;
        changed();
      },
      trade: (cursor, trade) => {
        if (trades.has(cursor) || trade.checkpoint <= dropped) return;
        trades.set(cursor, trade);
        for (const [known, { timestampMs, checkpoint }] of trades) {
          if (trade.timestampMs - timestampMs <= HEARD_FOR_MS) break;
          trades.delete(known);
          dropped = Math.max(dropped, checkpoint);
        }
        // However many trades land, the block is drawn once a frame.
        if (!atBatchEnd(changed) && !frame) frame = requestAnimationFrame(changed);
      },
    });
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, [coinType, key]);
  return store.heard;
}
