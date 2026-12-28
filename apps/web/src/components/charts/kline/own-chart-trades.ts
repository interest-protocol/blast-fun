"use client";

import { isValidStructTag, normalizeStructTag } from "@mysten/sui/utils";
import { useCallback, useContext, useEffect, useMemo } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { servedUsd } from "@blast/core/lib/format.ts";
import { HOME_CHART_TRADES_MAX, HOME_CHART_TRADES_SPAN_MS, type HomeChartTrade } from "@blast/core/modules/social/contracts/coin-market.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { retryDelay, retryOnce } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { ChartCoin, OwnTradeHistory } from "./chart-coin.ts";
import { isOwnTrade, type PersonTrade } from "./people-bubbles.ts";

const NO_HISTORY: readonly HomeChartTrade[] = [];
const NO_TRADES: readonly PersonTrade[] = [];
/** Trades made while the page is open are kept as the chart sees them; this only fills in the ones before it. */
const OWN_HISTORY_STALE_MS = 5 * 60_000;
const WINDOW_STEP_MS = 30_000;

async function loadOwnTrades(getAccessToken: () => Promise<string | null>, coin: string, signal: AbortSignal) {
  const { fetchMyChartTrades } = await import("#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts");
  const to = Math.ceil(Date.now() / WINDOW_STEP_MS) * WINDOW_STEP_MS;
  return fetchMyChartTrades(getAccessToken, coin, to - HOME_CHART_TRADES_SPAN_MS, to, signal);
}

/** Who the viewer is on a chart: their account's wallets, in lower case, and its public name. */
export function useOwnTrader() {
  const account = useContext(SocialAccountContext)?.account ?? null;
  const walletKey = account?.wallets.map(({ address }) => address.toLowerCase()).join(",") ?? "";
  const wallets = useMemo<ReadonlySet<string>>(() => new Set(walletKey ? walletKey.split(",") : []), [walletKey]);
  const callsign = account?.callsign, avatarUrl = account?.avatar_url ?? null;
  const profile = useMemo(() => callsign === undefined ? null : { callsign, avatarUrl }, [callsign, avatarUrl]);
  return { wallets, walletKey, profile };
}

/** The viewer and the coin their chart trades are kept under; `coin` is null for a visitor or a malformed type. */
function useOwnTradesScope(coinType: string | null) {
  const { signedIn, sessionPending, sessionIdentity = "" } = useSocialViewer();
  const { walletKey } = useOwnTrader();
  const valid = signedIn && !sessionPending && !!coinType && isValidStructTag(coinType);
  return { coin: valid ? normalizeStructTag(coinType) : null, scope: sessionIdentity, walletKey };
}

/** `held` with the viewer's `own` trades it lacks, newest first; `held` itself when it has them all. */
export function keepOwnTrades(held: readonly PersonTrade[], own: readonly PersonTrade[]): readonly PersonTrade[] {
  const known = new Set(held.map(trade => trade.id));
  const fresh = own.filter(trade => !known.has(trade.id));
  if (!fresh.length) return held;
  return [...fresh, ...held].sort((a, b) => b.timestampMs - a.timestampMs).slice(0, HOME_CHART_TRADES_MAX);
}

/**
 * Keeps the viewer's own trades among the ones given. A tape holds only the coin's newest rows and a sale's feed leaves
 * out the smallest, so the viewer's own fill would leave the chart within minutes, or never reach it.
 */
export function useKeepOwnTrades(coinType: string | null) {
  const client = useAppQueryClient();
  const { coin, scope, walletKey } = useOwnTradesScope(coinType);
  const { wallets, profile } = useOwnTrader();
  const callsign = profile?.callsign;
  return useCallback((trades: readonly PersonTrade[]) => {
    if (!coin) return;
    const own = trades.filter(trade => isOwnTrade(trade, wallets, callsign));
    if (own.length) client.setQueryData<readonly PersonTrade[]>(queryKeys.me.keptChartTrades(scope, walletKey, coin), (held = NO_TRADES) => keepOwnTrades(held, own));
  }, [client, coin, scope, walletKey, wallets, callsign]);
}

/**
 * The signed-in account's own trades of `coin` over the chart's longest window, from every linked wallet
 * (`GET /api/social/me/home/trades`, the newest 200), and the kept ones. A listed coin has no such read
 * (`OwnTradeHistory`), so there the kept ones are all there is.
 */
function useOwnTrades(coinType: string | null) {
  const { getAccessToken } = useSocialViewer();
  const client = useAppQueryClient();
  const recorded = useContext(OwnTradeHistory);
  const { coin, scope, walletKey } = useOwnTradesScope(coinType);
  const { data: history, isLoading } = useQuery({
    queryKey: queryKeys.me.ownChartTrades(scope, walletKey, coin ?? ""),
    enabled: recorded && coin !== null && getAccessToken !== undefined,
    queryFn: ({ signal }) => loadOwnTrades(getAccessToken!, coin!, signal),
    staleTime: OWN_HISTORY_STALE_MS,
    refetchOnWindowFocus: false,
    retry: retryOnce,
    retryDelay,
  }, client);
  const { data: kept } = useQuery<readonly PersonTrade[]>({ queryKey: queryKeys.me.keptChartTrades(scope, walletKey, coin ?? ""), queryFn: skipToken }, client);
  return { history: coin && history?.coin_type === coin ? history.trades : NO_HISTORY, kept: coin && kept ? kept : NO_TRADES, reading: isLoading };
}

/**
 * The tape's trades with the account's earlier ones (`history`) and kept ones added, so the own-trades layer and the
 * viewer's face pick them up. A trade the tape already holds keeps the tape's row. An earlier one goes under the trading
 * wallet when the row names it, else under `wallet`, one of the account's own addresses.
 */
export function includeOwnTrades(tape: readonly PersonTrade[], history: readonly HomeChartTrade[], kept: readonly PersonTrade[], wallet: string | null): readonly PersonTrade[] {
  if (!wallet || (history.length === 0 && kept.length === 0)) return tape;
  const merged = new Map([...kept, ...tape].map(trade => [trade.id, trade]));
  for (const trade of history) {
    // The tape's id is the entry's position, without its kind.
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
 * The viewer's trades under their public name, as a sale's feed names its traders: one candle then draws the viewer
 * once, whichever source each trade came from. A sale's trades settle in several quote coins and an earlier row does not
 * say which, so the card prints their dollars alone.
 */
export function nameOwnTrades(trades: readonly PersonTrade[], wallets: ReadonlySet<string>, profile: Readonly<{ callsign: string; avatarUrl: string | null }>): readonly PersonTrade[] {
  return trades.map(trade => isOwnTrade(trade, wallets, profile.callsign) ? { ...trade, address: null, profile, quote: null } : trade);
}

/**
 * `tape` with the account's own trades of the chart's coin when `mine` (its own-trades layer is on). `named`: the page
 * handed the chart its trades, some under their traders' names; that list is as short as any other tape. `reading`: the
 * earlier ones are still on their way.
 */
export function useWithOwnTrades(tape: readonly PersonTrade[], named: boolean, mine: boolean): Readonly<{ trades: readonly PersonTrade[]; reading: boolean }> {
  const coin = useContext(ChartCoin);
  const wallet = useContext(SocialAccountContext)?.account?.wallets[0]?.address ?? null;
  const { wallets, profile } = useOwnTrader();
  const { history, kept, reading } = useOwnTrades(mine ? coin : null);
  const keep = useKeepOwnTrades(coin);
  useEffect(() => keep(tape), [keep, tape]);
  const trades = useMemo(() => {
    if (!mine) return tape;
    const own = includeOwnTrades(tape, history, kept, wallet);
    return named && profile ? nameOwnTrades(own, wallets, profile) : own;
  }, [mine, tape, history, kept, wallet, named, wallets, profile]);
  return { trades, reading };
}
