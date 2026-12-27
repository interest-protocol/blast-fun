"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinKey, tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useHidesOwn, useOwnWallets } from "../app-home/use-own-wallets.ts";
import { coinsByIdsQuery } from "../coin-home/home-client.ts";
import { type LiveState, nextOut, NO_TRADES, putOut, takeTrade } from "./live-trades.ts";
import type { CoinSum } from "./money-map.ts";

/** The tab's stream carries 24 pools at most, and the chart needs its own. */
const MOST_POOLS = 20;
/** A coin changes its pool once in its life, when it graduates. */
const POOLS_STALE_MS = 300_000;

/** Where a coin trades now: its curve until it graduates, then its pool. */
function poolOf(row: HomeCoin): string | null {
  const migrated = (row.curve?.lifecycle ?? row.lifecycle) === "migrated";
  return row.pool_key ?? row.pool_liquidity?.pool_key ?? (migrated || row.launch_id === null ? null : `blast_curve:${row.launch_id}`);
}

/** The pools of the wallet's dearest coins, each with its coin. The board's own read of their markets does not name them. */
function usePools(sums: readonly CoinSum[], on: boolean): readonly (readonly [pool: string, coinType: string])[] {
  // In one order, so that a price that moves does not ask again.
  const coins = on ? sums.filter(({ lead }) => lead.kind !== "cash" && lead.kind !== "presale").slice(0, MOST_POOLS).map(({ lead }) => lead.coinType).sort() : [];
  const { data } = useQuery({ ...coinsByIdsQuery(coins, "24h", 1, "row"), staleTime: POOLS_STALE_MS, refetchOnWindowFocus: false }, useAppQueryClient());
  return on ? (data?.coins ?? []).flatMap((row) => {
    const pool = poolOf(row);
    return pool ? [[pool, coinKey(row.coin_type) ?? row.coin_type] as const] : [];
  }) : [];
}

/** The trades others make in the wallet's coins, from the one stream the tab already has. A hidden tab gathers none. */
export function useLiveTrades({ sums, expected, on }: Readonly<{ sums: readonly CoinSum[]; expected: ExpectedDeployment | null; on: boolean }>): LiveState & Readonly<{ follows: boolean }> {
  const [state, setState] = useState<LiveState>(NO_TRADES);
  const pools = usePools(sums, on);
  const coins = new Map(pools);
  const hidesOwn = useHidesOwn(), own = useOwnWallets();
  /** The line is about the others. Asked again before it is shown: the account may be read, or amounts hidden, after the trade came in. */
  const others = (trader: string | null) => !hidesOwn(trader) && !(trader && own.has(trader));
  const onTrade = useEffectEvent((pool: string, trade: Readonly<{ cursor: string; side: "buy" | "sell"; volumeUsd: string | null; trader: string | null; timestampMs: number }>) => {
    const coinType = coins.get(pool);
    if (!coinType || document.hidden || trade.volumeUsd === null || !others(trade.trader)) return;
    const live = { id: trade.cursor, coinType, side: trade.side, usd: Number(trade.volumeUsd), trader: trade.trader, at: trade.timestampMs };
    setState((now) => takeTrade(now, live, Date.now()));
  });
  useEffect(() => {
    const out = nextOut(state, Date.now());
    if (out === null) return;
    const timer = setTimeout(() => setState((now) => putOut(now, Date.now())), out);
    return () => clearTimeout(timer);
  }, [state]);
  // The same pools in another order are the same subscription.
  const wanted = pools.map(([pool]) => pool).sort().join(" ");
  useEffect(() => {
    if (!wanted) return;
    const stream = tabMarketStream()?.subscribe({
      pools: wanted.split(" "), expected,
      listener: { state: () => undefined, trade: ({ poolKey, trade, historical }) => { if (!historical) onTrade(poolKey, trade); } },
    });
    return () => stream?.stop();
  }, [wanted, expected]);
  // A trade in a coin the wallet has left is not its news.
  const told = state.trade && others(state.trade.trader) && sums.some(({ lead }) => lead.coinType === state.trade!.coinType) ? state.trade : null;
  return { ...state, trade: on ? told : null, follows: pools.length > 0 };
}
