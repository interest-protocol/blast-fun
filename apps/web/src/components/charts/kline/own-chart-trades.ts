"use client";

import { isValidStructTag, normalizeStructTag } from "@mysten/sui/utils";
import { useContext, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { servedUsd } from "@blast/core/lib/format.ts";
import { HOME_CHART_TRADES_SPAN_MS, type HomeChartTrade } from "@blast/core/modules/social/contracts/coin-market.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { ChartCoin } from "./chart-coin.ts";
import type { PersonTrade } from "./people-bubbles.ts";

const NO_TRADES: readonly HomeChartTrade[] = [];
/** The tape carries the trades made while the page is open; this only fills in the ones before it. */
const OWN_HISTORY_STALE_MS = 5 * 60_000;
const WINDOW_STEP_MS = 30_000;

async function loadOwnTrades(getAccessToken: () => Promise<string | null>, coin: string, signal: AbortSignal) {
  const { fetchMyChartTrades } = await import("#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts");
  const to = Math.ceil(Date.now() / WINDOW_STEP_MS) * WINDOW_STEP_MS;
  return fetchMyChartTrades(getAccessToken, coin, to - HOME_CHART_TRADES_SPAN_MS, to, signal);
}

/**
 * The signed-in account's own trades of `coin` over the chart's longest window, from every linked wallet
 * (`GET /api/social/me/home/trades`, the newest 200). The tape holds only the rows loaded on this visit, so
 * without these an earlier buy has no mark. Null or malformed `coinType` reads nothing.
 */
export function useOwnChartTrades(coinType: string | null): readonly HomeChartTrade[] {
  const coin = coinType && isValidStructTag(coinType) ? normalizeStructTag(coinType) : null;
  const viewer = useSocialViewer();
  const getAccessToken = viewer.getAccessToken;
  const enabled = !!coin && viewer.signedIn && !viewer.sessionPending && getAccessToken !== undefined;
  const { data } = useQuery({
    queryKey: [...queryKeys.me.portfolio(), "chart-trades", viewer.sessionIdentity ?? "", coin],
    enabled,
    queryFn: ({ signal }) => loadOwnTrades(getAccessToken!, coin!, signal),
    staleTime: OWN_HISTORY_STALE_MS,
    refetchOnWindowFocus: false,
    retry: false,
  }, useAppQueryClient());
  return enabled && data?.coin_type === coin ? data.trades : NO_TRADES;
}

/**
 * The tape's trades with the account's earlier ones added, under the trading wallet when the row names it and else
 * under `wallet`, one of the account's own addresses, so the own-trades layer and the viewer's face pick them up.
 * A trade the tape already holds keeps the tape's row.
 */
export function includeOwnTrades(activity: PersonTrade[], history: readonly HomeChartTrade[], wallet: string | null): PersonTrade[] {
  if (!wallet || history.length === 0) return activity;
  const merged = new Map(activity.map(trade => [trade.id, trade]));
  for (const trade of history) {
    const id = trade.entry_id.slice(2);
    if (merged.has(id)) continue;
    const address = trade.actor.type === "address" ? trade.actor.address : wallet;
    merged.set(id, {
      address, id, timestampMs: trade.timestamp_ms, side: trade.side, labels: [],
      usd: trade.usd === null ? null : servedUsd(trade.usd, trade.quote_atoms), quote: BigInt(trade.quote_atoms), meme: BigInt(trade.coin_atoms),
    });
  }
  return [...merged.values()];
}

/**
 * `tape` with the account's earlier trades of the chart's coin when `mine` (its own-trades layer is on) and the chart
 * draws the tape (`coinTrades` null; a chart handed its trades already has every venue's, own ones included).
 */
export function useWithOwnTrades(tape: PersonTrade[], coinTrades: readonly PersonTrade[] | null, mine: boolean): PersonTrade[] {
  const coin = useContext(ChartCoin);
  const wallet = useContext(SocialAccountContext)?.account?.wallets[0]?.address ?? null;
  const history = useOwnChartTrades(mine && coinTrades === null ? coin : null);
  return useMemo(() => includeOwnTrades(tape, history, wallet), [tape, history, wallet]);
}
