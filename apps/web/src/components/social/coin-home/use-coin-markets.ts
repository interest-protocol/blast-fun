"use client";

import { useQueries } from "@tanstack/react-query";
import { HOME_COINS_MAX_IDS, type HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { recentMarketBatches } from "../recent-coins/recent-coins.ts";
import { coinsByIdsQuery } from "./home-client.ts";
import { coinAtPrice } from "./live-market.ts";
import { marketClock, marketPoll } from "./market-batch.ts";
import { newerHomePrice, useHomePrices } from "./use-home-prices.ts";

/** One read answers a limited number of coins. */
function chunks(ids: readonly string[]) {
  return Array.from({ length: Math.ceil(ids.length / HOME_COINS_MAX_IDS) }, (_, i) => ids.slice(i * HOME_COINS_MAX_IDS, (i + 1) * HOME_COINS_MAX_IDS));
}

/** The market cap a coin's row shows. */
export function capOf(market: HomeCoin | undefined) {
  const cap = Number(market?.mobile_market?.market_cap_usd ?? market?.fdv_usd ?? 0);
  return cap > 0 ? cap : null;
}

/** The market of each coin on a screen: one shared read, then its prices as they move. */
export function useCoinMarkets(coins: readonly Readonly<{ coinType: string; symbol: string }>[], enabled: boolean) {
  const batches = enabled ? recentMarketBatches(coins.map(coin => ({ ...coin, presaleId: null, iconUrl: null })), "").flatMap(chunks) : [];
  const reads = useQueries({ queries: batches.map(ids => ({ ...coinsByIdsQuery(ids, "24h", 1, "market"), refetchInterval: marketPoll })) }, useAppQueryClient());
  const pages = reads.flatMap(read => read.data ? [read.data] : []);
  const latest = useHomePrices(pages.flatMap(page => page.coins), enabled);
  const markets = new Map<string, HomeCoin>();
  // A row of a read that failed since is old, and so is a price the read had no newer one for, unless a price that is still live has passed it.
  const old = new Set(batches.flatMap((ids, i) => reads[i]?.isError ? ids.map(id => coinKey(id) ?? id) : []));
  for (const page of pages) for (const row of page.coins) {
    const { as_of } = marketClock(page, row.presale_id ?? row.coin_type);
    const key = coinKey(row.coin_type) ?? row.coin_type;
    const live = newerHomePrice(latest, row, as_of.checkpoint);
    if ("retainedMarketAsOf" in row) old.add(key);
    if (live && !live.left) old.delete(key);
    markets.set(key, coinAtPrice(row, live));
  }
  return { market: (coinType: string) => markets.get(coinKey(coinType) ?? coinType), pending: reads.some(read => read.isPending),
    /** This coin's price is of an earlier read: its own last one did not come through, or came without a price. */
    isOld: (coinType: string) => old.has(coinKey(coinType) ?? coinType),
    /** The last read did not come through: the figures are those of the one before it. */
    failed: reads.some(read => read.isError), retry: () => Promise.all(reads.map(read => read.refetch())) };
}
