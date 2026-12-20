"use client";

import { useQuery } from "@tanstack/react-query";
import { useContext } from "react";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { CoinPageRanges } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { coinsByIdsQuery } from "../coin-home/home-client.ts";
import { coinAtPrice } from "../coin-home/live-market.ts";
import { newerHomePrice, useHomePrices } from "../coin-home/use-home-prices.ts";
import type { RecentCoin } from "./recent-coins.ts";

export function dayMove(coin: HomeCoin, price: Parameters<typeof coinAtPrice>[1], asOf: number, now: number) {
  if (price === null || (coin.presale_id && coin.lifecycle !== "migrated")) return null;
  if (!price && "retainedMarketAsOf" in coin) return null;
  const inputs = coin.live_inputs;
  const expires = inputs?.open_24h_until_ms ?? inputs?.baselines_until_ms;
  if (expires != null && now >= expires) return null;
  if (price?.fresh_until_ms != null && now >= price.fresh_until_ms) return null;
  if (now - Math.max(asOf, price?.as_of_ms ?? 0) > PORTFOLIO_PRICE_MAX_AGE_MS) return null;
  return coinAtPrice(coin, price).change_24h_bps;
}

/** The open terminal already owns its 24h change. Other coins share one
 * bounded Home read and the tab's existing display-price subscription. */
export function useRecentMoves(coins: readonly RecentCoin[], current: string, hidden: boolean) {
  const change = useContext(CoinPageRanges)?.["24h"];
  const ids = hidden ? [] : coins
    .filter(c => c.coinType !== current && (c.presaleId || COIN_TYPE.test(c.coinType)))
    .map(c => c.presaleId ?? c.coinType).sort();
  const read = useQuery({
    ...coinsByIdsQuery(ids, "24h", 1, "market"),
    refetchInterval: query => pollInterval(60_000, query),
  }, useAppQueryClient());
  const rows = read.data?.coins ?? [];
  const latest = useHomePrices(rows, ids.length > 0);
  const now = useChartClock(5_000, ids.length > 0);
  const moves = new Map<string, number | null>();
  const asOf = read.data?.as_of;
  if (!hidden && !read.isError && asOf && now != null) {
    for (const row of rows) {
      const key = coinKey(row.coin_type);
      if (!key) continue;
      const price = newerHomePrice(latest, row, asOf.checkpoint);
      moves.set(key, dayMove(row, price, asOf.timestamp_ms, now));
    }
  }
  if (!hidden) moves.set(current, change ?? null);
  return moves;
}
