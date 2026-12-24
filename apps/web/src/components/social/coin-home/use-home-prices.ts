"use client";

import { useEffect, useEffectEvent, useState } from "react";

import { coinKey, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import type { StreamPriceFrame } from "#web/components/launchpad/stream-prices.ts";
import {
  displayPriceCoinSchema,
  MARKET_STREAM_BUDGET,
  type DisplayPrice,
  type MarketTradeCue,
} from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

/** Receipt stamp and direction from a confirmed trade event. */
export type HomeTrade = Readonly<{ at: number; direction: 1 | -1 }>;
type Observation = (DisplayPrice | { removed: true } | { lapsed: true }) & Readonly<{ checkpoint: number }>;

/**
 * The coins a Home list streams prices for, up to the requested number of migrated coins on the page. Sticky,
 * so a poll that swaps rows 20 and 21 does not resubscribe every tab: a coin already streamed stays while it is
 * still a migrated row on the page, and free slots fill in row order, so the visible rows get live prices.
 * A coin with a paid place (`paid`) takes a slot at once: a boost can begin while the page is open.
 * Sorted, so the result changes only when the membership does.
 */
export function homePriceCoins(coins: readonly Pick<HomeCoin, "lifecycle" | "coin_type">[], previous: readonly string[] = [], max: number = MARKET_STREAM_BUDGET.maxPriceCoinsPerClient, paid: readonly string[] = []): readonly string[] {
  const onPage = new Set<string>();
  for (const coin of coins) {
    if (coin.lifecycle !== "migrated") continue;
    const type = coinKey(coin.coin_type);
    if (type && displayPriceCoinSchema.safeParse(type).success ) onPage.add(type);
  }
  const kept = new Set([...new Set([...paid.map(coinKey), ...previous])].filter((type): type is string => type !== null && onPage.has(type)).slice(0, max));
  for (const type of onPage) {
    if (kept.size >= max) break;
    kept.add(type);
  }
  return [...kept].sort();
}

export function useHomePrices(coins: readonly Pick<HomeCoin, "lifecycle" | "coin_type">[], enabled: boolean, onTradeCue?: (cue: MarketTradeCue) => void, max?: number, paid?: readonly string[]) {
  const tradeCues = onTradeCue !== undefined;
  const receiveCue = useEffectEvent((cue: MarketTradeCue) => onTradeCue?.(cue));
  const [latest, setLatest] = useState<ReadonlyMap<string, Observation>>(() => new Map());
  const [streamed, setStreamed] = useState<readonly string[]>([]);
  const picked = enabled ? homePriceCoins(coins, streamed, max, paid) : [];
  const subscriptionKey = picked.join("|");
  // Remembered for the next render's pick (React's "adjust state while rendering"): set only on a change.
  if (subscriptionKey !== streamed.join("|")) {
    setStreamed(picked);
    setLatest(previous => observeFrame(previous, picked, { checkpoint: 0, prices: [] }));
  }

  useEffect(() => {
    if (!subscriptionKey) return;
    const priceCoins = subscriptionKey.split("|");
    const receive = (frame: StreamPriceFrame) => setLatest((previous) => observeFrame(previous, priceCoins, frame));
    const subscription = tabMarketStream()?.subscribe({
      pools: [],
      priceCoins,
      expected: null,
      listener: { state: () => {}, prices: receive, ...(tradeCues ? { tradeCue: (cue) => receiveCue(cue) } : {}) },
    });
    return () => subscription?.stop();
  }, [subscriptionKey, tradeCues]);

  return latest;
}

/** Apply the price observations. Trade identity comes from the activity and trade-cue frames. */
export function observeFrame(
  previous: ReadonlyMap<string, Observation>,
  priceCoins: readonly string[],
  { checkpoint, prices, removed, lapsed }: StreamPriceFrame,
): ReadonlyMap<string, Observation> {
  const next = new Map(priceCoins.flatMap((type) => {
    const price = previous.get(type);
    return price ? [[type, price] as const] : [];
  }));
  let changed = next.size !== previous.size;
  for (const price of prices) {
    const current = next.get(price.coin_type);
    if (current && checkpoint < current.checkpoint) continue;
    if (current && "as_of_ms" in current && price.as_of_ms < current.as_of_ms &&
      (checkpoint === current.checkpoint || price.fresh_until_ms === undefined)) continue;
    next.set(price.coin_type, { ...price, checkpoint });
    changed = true;
  }
  for (const coin of removed ?? []) {
    if (checkpoint < (next.get(coin)?.checkpoint ?? 0)) continue;
    next.set(coin, { checkpoint, removed: true });
    changed = true;
  }
  for (const coin of lapsed ?? []) {
    if (checkpoint < (next.get(coin)?.checkpoint ?? 0)) continue;
    next.set(coin, { checkpoint, lapsed: true });
    changed = true;
  }
  return changed ? next : previous;
}

/** Whether the last the stream said of a coin is a price, and it still stands. */
export function streamsPrice(latest: ReadonlyMap<string, Observation>, coin: Pick<HomeCoin, "coin_type">): boolean {
  const type = coinKey(coin.coin_type);
  const price = type ? latest.get(type) : undefined;
  return price !== undefined && !("removed" in price || "lapsed" in price);
}

/** A timestamp tie can only be broken by the market watermark read alongside the HTTP price. */
export function newerHomePrice(
  latest: ReadonlyMap<string, Observation>,
  coin: HomeCoin,
  checkpoint: number,
): DisplayPrice | null | undefined {
  if (coin.lifecycle !== "migrated" || !latest.size) return undefined;
  const type = coinKey(coin.coin_type);
  const price = type ? latest.get(type) : undefined;
  // The stream stopped after this checkpoint: only a read made later is newer than what it last said.
  if (price && "lapsed" in price) return checkpoint > price.checkpoint ? undefined : null;
  const marketCheckpoint = coin.live_inputs?.price_checkpoint;
  if (!price || price.checkpoint < (marketCheckpoint ?? checkpoint)) return undefined;
  // Null actively clears the snapshot. Undefined leaves the read in control.
  if ("removed" in price) return null;
  if (price.fresh_until_ms !== undefined && price.checkpoint > (marketCheckpoint ?? checkpoint)) return price;
  const asOf = coin.price_as_of_ms ?? 0;
  if (price.as_of_ms === asOf) {
    return marketCheckpoint !== undefined && price.checkpoint > marketCheckpoint ? price : undefined;
  }
  return price.as_of_ms > asOf ? price : undefined;
}
