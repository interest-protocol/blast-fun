import { createContext, useCallback, useContext, useSyncExternalStore } from "react";

import { deploymentMismatch, type ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { Provenance } from "@blast/core/modules/launchpad-contract/read.ts";

/** Raw quote atoms per meme atom; consumers apply the coin's decimals. */
export type ChartPriceUpdate = Readonly<{ price: string; poolKey: string; cursor: string | null; quiet?: true; provenance: Provenance }>;

export type ChartPriceRead = (ChartPriceUpdate & Readonly<{ behindFence?: true }>) |
  Readonly<{ price: null; provenance: Provenance; coveredByLive?: true }>;

/** HTTP includes the whole checkpoint; a trade cursor may only cover its first transaction. */
export function priceCoversHeader(update: ChartPriceUpdate, checkpoint: number | null): boolean {
  const streamed = update.provenance.checkpoint;
  if (streamed === null) return false;
  return update.cursor === null ? streamed >= (checkpoint ?? -1) : streamed > (checkpoint ?? -1);
}

type Listener = Readonly<{ expected: ExpectedDeployment | null; receive: (price: ChartPriceUpdate | null) => void }>;
const listeners = new Map<string, Set<Listener>>();
const currentPrices = new Map<string, ChartPriceRead>();
const noPrice = () => null;

export function chartPriceRead(poolKey: string | null): ChartPriceRead | null {
  return poolKey === null ? null : currentPrices.get(poolKey) ?? null;
}

const ownTrades = new Map<string, number>();
const ownTradeListeners = new Set<() => void>();

/** The viewer's own trade on `launchId` settled at `checkpoint`. */
export function noteOwnTrade(launchId: string, checkpoint: number): void {
  if (checkpoint <= (ownTrades.get(launchId) ?? -1)) return;
  ownTrades.set(launchId, checkpoint);
  for (const listener of ownTradeListeners) listener();
}

function subscribeOwnTrades(changed: () => void): () => void {
  ownTradeListeners.add(changed);
  return () => ownTradeListeners.delete(changed);
}

/** Calls `settled` after each of the viewer's own trades on `launchId`, wherever on the page it was made. Returns the unsubscribe. */
export function onOwnTrade(launchId: string, settled: () => void): () => void {
  let last = ownTrades.get(launchId);
  return subscribeOwnTrades(() => {
    const now = ownTrades.get(launchId);
    if (now === last) return;
    last = now;
    settled();
  });
}

/** The checkpoint of the viewer's latest trade on `launchId` in this tab. */
export function useOwnTradeCheckpoint(launchId: string | null): number | null {
  return useSyncExternalStore(subscribeOwnTrades, () => launchId === null ? null : ownTrades.get(launchId) ?? null, noPrice);
}

/** The launch whose pool `poolKey` prices, for `useChartPrice` calls below the one that names it. */
export const ChartPriceLaunch = createContext<Readonly<{ poolKey: string | null; launchId: string }> | null>(null);

/**
 * The pool's best known price. `checkpoint` holds it to a read the caller already shows. With a
 * launch (`launchId`, or `ChartPriceLaunch` above), a price after the viewer's own trade counts
 * once its checkpoint includes that trade. A trade frame from that checkpoint may precede the
 * viewer's own transaction, but the stream delivers the rest of the checkpoint with it.
 */
export function useChartPrice(poolKey: string | null, checkpoint: number | null = null, ownLaunch?: string): ChartPriceUpdate | null {
  const read = useChartPriceRead(poolKey, checkpoint, ownLaunch);
  return read?.price != null ? read : null;
}

/** A fresh empty history is a different result from a price read that has not answered yet. */
export function useChartPriceRead(poolKey: string | null, checkpoint: number | null = null, ownLaunch?: string): ChartPriceRead | null {
  const launch = useContext(ChartPriceLaunch);
  const launchId = ownLaunch ?? (launch && launch.poolKey === poolKey ? launch.launchId : null);
  const ownTrade = useOwnTradeCheckpoint(launchId);
  const subscribe = useCallback((changed: () => void) => poolKey
    ? subscribeChartPrice(poolKey, null, changed)
    : () => {}, [poolKey]);
  const read = useSyncExternalStore(subscribe, () => chartPriceRead(poolKey), noPrice);
  if (!read || (read.provenance.checkpoint ?? -1) < (ownTrade ?? -1)) return null;
  if (read.price === null) return checkpoint === null || (read.provenance.checkpoint ?? -1) >= checkpoint ? read : null;
  return priceCoversHeader(read, checkpoint) ? read : null;
}

/** Shares the chart's accepted prices with the coin header, without another connection. */
export function subscribeChartPrice(poolKey: string, expected: ExpectedDeployment | null, onPrice: Listener["receive"]): () => void {
  const pool = listeners.get(poolKey) ?? new Set<Listener>();
  const listener = { expected, receive: onPrice };
  pool.add(listener);
  listeners.set(poolKey, pool);
  return () => {
    pool.delete(listener);
    if (pool.size === 0) listeners.delete(poolKey);
  };
}

export function publishChartPrice(poolKey: string, read: ChartPriceRead | null): void {
  if (read) currentPrices.set(poolKey, read);
  else currentPrices.delete(poolKey);
  const price = read?.price != null ? read : null;
  for (const listener of listeners.get(poolKey) ?? []) {
    listener.receive(price && !deploymentMismatch(price.provenance, listener.expected) ? price : null);
  }
}
