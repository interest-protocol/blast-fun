"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";

import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";

import { ownKeys } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { ANSWER_TTL_MS, learnTapeName } from "../buy-alerts/tape-names.ts";
import { SocialAccountContext } from "../use-social-account";
import { boardTrades, landedAfter, mergeTrades, paidOf, readTrades, type LiveTrade } from "./live-trades-model.ts";
import { tickerPaid, tickerTradeId } from "./phone-home-model.ts";
import type { HomeTickerTrade, SettledTickerTrade } from "./use-home-board.ts";
import { everyonesPage, liveTradesQuery, rowsOf } from "./use-live-trades.ts";
import { useHidesOwn } from "./use-own-wallets.ts";

const page = {
  subscribe(listener: () => void) {
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
  shown: () => document.visibilityState === "visible",
  server: () => false,
};

/** The tabs that have asked, by their cache. */
const asked = new WeakSet<QueryClient>();

/**
 * The server's list, asked for once in a tab's life and only by a page on screen: an answer or a failure is the end of it,
 * and so is leaving the page before either.
 */
function useOneRead(on: boolean) {
  const client = useAppQueryClient();
  const shown = useSyncExternalStore(page.subscribe, page.shown, page.server);
  const read = useQuery({
    ...liveTradesQuery(),
    enabled: ({ state }) => on && shown && !asked.has(client) && state.dataUpdateCount === 0,
    retry: false, refetchInterval: false, refetchOnReconnect: false, gcTime: Infinity,
  }, client);
  const asking = read.fetchStatus === "fetching";
  useEffect(() => { if (asking) asked.add(client); }, [asking, client]);
  return read;
}

/**
 * Hands the read's own answer of who made the trade to the tape, as old as that read. So the name goes with the device's
 * switch and lapses like any other on the tape, which asks for it again while the line shows the trade (`useShownName`).
 */
function useNamed(trade: LiveTrade | null): void {
  const position = trade?.position;
  const { callsign, avatar = null, saidAtMs = 0 } = trade?.account ?? {};
  useLayoutEffect(() => {
    if (position === undefined || callsign === undefined || Date.now() - saidAtMs >= ANSWER_TTL_MS) return;
    learnTapeName(position, { callsign, avatarUrl: avatar }, saidAtMs);
  }, [position, callsign, avatar, saidAtMs]);
}

/** The server's settled amounts by the trade's id in its list, as far as the page has read them. It asks for nothing itself. */
function useSettledAmounts() {
  const { data } = useQuery({ ...liveTradesQuery(), enabled: false }, useAppQueryClient());
  return useMemo(() => {
    const read = readTrades(everyonesPage(data));
    return (id: string | null | undefined) => {
      const row = read.find((trade) => trade.id === id && !trade.cut);
      return row && paidOf(row);
    };
  }, [data]);
}

/** The ticker's trade with its settled amounts in place of the ones it executed at. Settled without a dollar price or in several coins, the estimate goes too. */
export function useSettledTrade(ticker: HomeTickerTrade | null): SettledTickerTrade | null {
  const amounts = useSettledAmounts();
  return useMemo(() => {
    const settled = ticker && amounts(tickerTradeId(ticker));
    return settled ? { ...ticker, ...settled } : ticker;
  }, [amounts, ticker]);
}

/** The same for a line already drawn, which the keyboard's focus holds while newer trades come. `draw`: the amounts as that line has them. */
export function useSettledLine<Paid extends object>(draw: (paid: ReturnType<typeof tickerPaid>) => Paid) {
  const amounts = useSettledAmounts();
  return useCallback(<Line extends Readonly<{ trade?: string }>>(line: Line): Line => {
    const settled = amounts(line.trade);
    return settled ? { ...line, ...draw(tickerPaid(settled)) } : line;
  }, [amounts, draw]);
}

/**
 * The newest real trade from before the page opened, by anyone but the viewer: the last one the first board knows of,
 * then the day's newest from the server, which names its trader. Null once the ticker has a newer one. `on`: the
 * line may ask the server, which it does only until a trade lands here.
 */
export function useLastTrade(initial: AppHome | null, on: boolean, ticker: SettledTickerTrade | null): LiveTrade | null {
  const { data } = useOneRead(on && !ticker);
  const board = useMemo(() => boardTrades(rowsOf(initial?.columns ?? null)), [initial]);
  const trades = useMemo(() => mergeTrades(readTrades(everyonesPage(data)), [], board), [data, board]);
  const own = ownKeys(useContext(SocialAccountContext));
  const hides = useHidesOwn();
  const newest = trades.find(({ account, wallet }) => {
    const who = account?.callsign ?? wallet ?? null;
    return !hides(who) && !(who && own?.has(who));
  });
  const last = newest && (!ticker || landedAfter(newest, ticker)) ? newest : null;
  useNamed(last);
  return last;
}
