"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { pricesByKey, salesPricesQuery } from "../prices/price-client.ts";
import { watchedCoinIds, type WatchlistRow } from "./watchlist-model.ts";

/**
 * The coin rows' last 24 hours (R3-20's public `GET /api/social/prices`, the
 * shared sales query Blast mode's lanes and the feed's moves make): each
 * sale's `change_24h_bps` once the read answered, null without one or when
 * it failed (the line is left out); a sale the read has not answered yet is
 * missing. A new set of coins keeps the last answer for the ones it had.
 */
export function useWatchedChanges(rows: readonly WatchlistRow[]): ReadonlyMap<string, number | null> {
  const client = useAppQueryClient();
  const ids = watchedCoinIds(rows).join(",");
  const read = useQuery({ ...salesPricesQuery(ids), enabled: ids !== "", placeholderData: keepPreviousData }, client);
  const { data, isError, isPlaceholderData } = read;
  return useMemo(() => {
    const found = pricesByKey(data ?? null);
    const settled = isError || (data !== undefined && !isPlaceholderData);
    return new Map(ids.split(",").flatMap((id) => {
      const price = found.get(id);
      return price ? [[id, price.change_24h_bps] as const] : settled ? [[id, null] as const] : [];
    }));
  }, [ids, data, isError, isPlaceholderData]);
}
