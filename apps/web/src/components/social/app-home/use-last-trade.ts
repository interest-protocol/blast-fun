"use client";

import { useQuery } from "@tanstack/react-query";
import { useContext, useMemo } from "react";

import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";

import { ownKeys } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { SocialAccountContext } from "../use-social-account";
import { boardTrades, mergeTrades, readTrades, type LiveTrade } from "./live-trades-model.ts";
import { everyonesPage, liveTradesQuery, rowsOf } from "./use-live-trades.ts";
import { useHidesOwn } from "./use-own-wallets.ts";

/**
 * The newest real trade from before the page opened, by anyone but the viewer: the last one the first board knows of,
 * then the day's newest from the server, which names its trader. `on` false once a trade has landed here, so a tab that
 * hears trades reads it once at most.
 */
export function useLastTrade(initial: AppHome | null, on: boolean): LiveTrade | null {
  const { data } = useQuery({ ...liveTradesQuery(), enabled: on }, useAppQueryClient());
  const board = useMemo(() => boardTrades(rowsOf(initial?.columns ?? null)), [initial]);
  const trades = useMemo(() => mergeTrades(readTrades(everyonesPage(data)), [], board), [data, board]);
  const own = ownKeys(useContext(SocialAccountContext));
  const hides = useHidesOwn();
  return trades.find(({ account, wallet }) => {
    const who = account?.callsign ?? wallet ?? null;
    return !hides(who) && !(who && own?.has(who));
  }) ?? null;
}
