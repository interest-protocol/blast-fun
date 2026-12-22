"use client";

import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { coinsByIdsQuery } from "../coin-home/home-client.ts";
import { listedMarketBatches, matchesListing, type SearchCoin, type SearchCoinListing } from "./search-model.ts";

/** Both search surfaces share the market-detail cache and the same exact identity check.
 * Callers pass only the coins they show, so looking up both type and sale id needs no secondary index. */
export function useListedMarkets(listed: readonly SearchCoinListing[], enabled: boolean) {
  const batches = useMemo(() => listedMarketBatches(listed), [listed]);
  const reads = useQueries({ queries: batches.map(ids => ({
    ...coinsByIdsQuery(ids, "24h", 1, "market"), enabled,
  })) }, useAppQueryClient());
  // A failed refetch leaves the previous answer in the shared cache. Search
  // has no as-of indicator, so hide it during retries and after a failure.
  const markets = reads.flatMap(read => read.isSuccess && read.failureCount === 0 ? read.data.coins : []);
  return {
    settled: reads.every(read => read.data !== undefined || read.isError),
    marketFor: (coin: Pick<SearchCoin, "coinType" | "presaleId">) => markets.find(market => matchesListing(coin, market)),
  };
}
