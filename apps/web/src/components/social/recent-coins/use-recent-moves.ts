"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { useContext } from "react";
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
import { recentMarketBatches, type RecentCoin } from "./recent-coins.ts";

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

/** The chart's return is a number without a start time. Observe the existing
 * bonding header read without fetching it, so a short window is never
 * advertised as a 24h return. Sales use their market's own 24h window. */
function useTerminalMove(current: string) {
  const change = useContext(CoinPageRanges)?.["24h"];
  const header = useQuery({
    ...coinsByIdsQuery([current], "24h", undefined, "row"),
    enabled: false,
  }, useAppQueryClient());
  const coin = header.data?.coins.find(row => coinKey(row.coin_type) === current);
  const retained = coin && "retainedMarketAsOf" in coin;
  return { change: retained ? null : change ?? null, since: coin?.change_24h_from_ms };
}

function readOptions(ids: string[]) {
  return {
    ...coinsByIdsQuery(ids, "24h", 1, "market"),
    refetchInterval: (query: Parameters<typeof pollInterval>[1]) => pollInterval(60_000, query),
  };
}

export function useRecentMoves(coins: readonly RecentCoin[], current: string, hidden: boolean) {
  const terminal = useTerminalMove(current);
  const batches = hidden ? [] : recentMarketBatches(coins, current);
  const reads = useQueries({ queries: batches.map(readOptions) }, useAppQueryClient());
  const answers = reads.flatMap(read => read.isSuccess && !read.failureCount ? [read.data] : []);
  const rows = answers.flatMap(page => page.coins);
  const latest = useHomePrices(rows, batches.length > 0);
  const now = useChartClock(5_000, batches.length > 0);
  const moves = new Map<string, ReturnType<typeof useTerminalMove>>();
  if (hidden) return moves;
  moves.set(current, terminal);
  if (now == null) return moves;
  for (const { coins: markets, as_of } of answers) {
    for (const row of markets) {
      const key = coinKey(row.coin_type);
      if (!key || key === current || !coins.some(c => c.coinType === key && c.presaleId === row.presale_id)) continue;
      const price = newerHomePrice(latest, row, as_of.checkpoint);
      moves.set(key, { change: dayMove(row, price, as_of.timestamp_ms, now), since: row.change_24h_from_ms });
    }
  }
  return moves;
}
