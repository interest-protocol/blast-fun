"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { useContext } from "react";
import type { HomeCoin, HomeCoinsByIds } from "@blast/core/web/contracts/home.ts";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { CoinPageRanges } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { coinsByIdsQuery } from "../coin-home/home-client.ts";
import { coinAtPrice } from "../coin-home/live-market.ts";
import { newerHomePrice, useHomePrices } from "../coin-home/use-home-prices.ts";
import { recentMarketBatches, type RecentCoin } from "./recent-coins.ts";

/** Undefined while loading, null when no reliable comparison is available. */
export type RecentMove = Readonly<{ change: number | null | undefined; since?: number }>;

export function dayMove(coin: HomeCoin, price: Parameters<typeof coinAtPrice>[1], asOf: number, now: number) {
  if (price === null || (coin.presale_id && coin.lifecycle !== "migrated")) return null;
  if (!price && "retainedMarketAsOf" in coin) return null;
  const inputs = coin.live_inputs;
  const expires = inputs?.open_24h_until_ms ?? inputs?.baselines_until_ms;
  if (price?.fresh_until_ms != null && now >= price.fresh_until_ms) return null;
  if (coin.change_24h_from_ms != null && now - coin.change_24h_from_ms >= HOME_WINDOW_MS["24h"]) return null;
  // The opening price rolls at the minute boundary, independently of our 60s poll.
  // Never apply a later tick to that open. The server's measured change has its own age.
  if (expires != null && now >= expires) {
    return "retainedMarketAsOf" in coin || now - asOf > PORTFOLIO_PRICE_MAX_AGE_MS ? null : coin.change_24h_bps;
  }
  if (now - Math.max(asOf, price?.as_of_ms ?? 0) > PORTFOLIO_PRICE_MAX_AGE_MS) return null;
  return coinAtPrice(coin, price).change_24h_bps;
}

/** The chart's return is a number without a start time. Observe the existing
 * bonding header read without fetching it, so a short window is never
 * advertised as a 24h return. Sales use their market's own 24h window. */
function useTerminalMove(current: string): RecentMove {
  const change = useContext(CoinPageRanges)?.["24h"];
  const header = useQuery({
    ...coinsByIdsQuery([current], "24h", undefined, "row"),
    enabled: false,
  }, useAppQueryClient());
  const coin = header.data?.coins.find(row => coinKey(row.coin_type) === current);
  const retained = coin && "retainedMarketAsOf" in coin;
  return { change: retained ? null : change ?? (header.isLoading ? undefined : null), since: coin?.change_24h_from_ms };
}

function readOptions(ids: string[]) {
  return {
    ...coinsByIdsQuery(ids, "24h", 1, "market"),
    refetchInterval: (query: Parameters<typeof pollInterval>[1]) => pollInterval(60_000, query),
  };
}

// Switching coins changes the batch key. Until it answers, reuse the newest public
// snapshot for each pending coin, with its own clock and the same expiry rules.
function pendingMoves(client: ReturnType<typeof useAppQueryClient>, pending: readonly RecentCoin[], now: number) {
  const moves = new Map<string, RecentMove>();
  if (!pending.length) return moves;
  const pages = client.getQueriesData<HomeCoinsByIds>({
    queryKey: [...queryKeys.home.coinLists, "24h"],
    predicate: ({ queryKey, state }) => state.status === "success" && !state.isInvalidated && !state.fetchFailureCount
      && (queryKey.at(-1) === "row_details" || queryKey.at(-1) === "rolling_market_details"),
  }).flatMap(([, page]) => page && now - page.as_of.timestamp_ms <= PORTFOLIO_PRICE_MAX_AGE_MS ? [page] : []);
  pages.sort((a, b) => b.as_of.timestamp_ms - a.as_of.timestamp_ms);
  for (const coin of pending) {
    let move: RecentMove = { change: undefined };
    for (const page of pages) {
      if (page.missing.includes(coin.presaleId ?? coin.coinType)) break;
      const row = page.coins.find(item => item.presale_id === coin.presaleId && coinKey(item.coin_type) === coin.coinType);
      if (!row) continue;
      move = { change: dayMove(row, undefined, page.as_of.timestamp_ms, now) ?? undefined, since: row.change_24h_from_ms };
      break;
    }
    moves.set(coin.coinType, move);
  }
  return moves;
}

export function useRecentMoves(coins: readonly RecentCoin[], current: string, hidden: boolean) {
  const terminal = useTerminalMove(current);
  const batches = hidden ? [] : recentMarketBatches(coins, current);
  const client = useAppQueryClient();
  const reads = useQueries({ queries: batches.map(readOptions) }, client);
  const answers = reads.flatMap(read => read.isSuccess && !read.failureCount ? [read.data] : []);
  const rows = answers.flatMap(page => page.coins);
  const latest = useHomePrices(rows, batches.length > 0);
  const now = useChartClock(5_000, !hidden && (batches.length > 0 || terminal.change === undefined));
  if (hidden) return new Map<string, RecentMove>();
  if (now == null) return new Map([[current, terminal]]);
  const waiting = new Set(reads.flatMap((read, i) => read.isLoading ? batches[i] : []));
  const pending = coins.filter(coin => coin.coinType === current ? terminal.change === undefined : waiting.has(coin.presaleId ?? coin.coinType));
  const moves = pendingMoves(client, pending, now);
  if (!moves.has(current)) moves.set(current, terminal);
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
