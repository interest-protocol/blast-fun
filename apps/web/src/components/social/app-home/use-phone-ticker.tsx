"use client";

import { useMemo } from "react";
import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import type { PortfolioInput } from "./portfolio/index.ts";
import { LAUNCHES_WINDOW, liveFigures } from "./app-home-model.ts";
import { TICKER_MOVERS_FRESH_MS, tickerMovers, tickerTrade } from "./phone-home-model.ts";
import { useHomeMarketTicker, useHomeTradeHistory } from "./use-home-board.ts";
import { useTickerHint } from "./use-ticker-hint.ts";
import { useQuery } from "@tanstack/react-query";
import { PhoneTicker } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { appHomeQuery } from "./app-home-client";
import { useTapeNames } from "../buy-alerts/tape-names";
import { useKeptTrade } from "./use-kept-trade";
import { boardCoins } from "./desktop/desktop-home-model";

/** Reuse the board when mounted and its cached public read on every other phone screen. */
export function usePhoneTicker({ initial, initialAt, nowMs, board, enabled, live }: Readonly<{
  initial?: AppHome | null;
  initialAt?: number;
  nowMs: number;
  board?: Omit<NonNullable<PortfolioInput["board"]>, "nowMs"> | null;
  enabled: boolean;
  live: boolean;
}>) {
  // The kept trade is held here, above the tabs; every board updates it through the history it hands back.
  const { history: tradeHistory, kept: keptTrade } = useKeptTrade(useHomeTradeHistory());
  useHomeMarketTicker(tradeHistory, live);
  // A trade by any public Blast account carries their callsign and face on the ticker.
  const tapeNames = useTapeNames();
  const client = useAppQueryClient();
  const launchRead = useQuery({
    ...appHomeQuery(LAUNCHES_WINDOW),
    enabled: enabled && board?.board == null,
    staleTime: TICKER_MOVERS_FRESH_MS,
    refetchInterval: TICKER_MOVERS_FRESH_MS,
    initialData: initial?.window === LAUNCHES_WINDOW ? initial : undefined,
    initialDataUpdatedAt: initialAt,
  }, client);
  const read = board?.board ?? launchRead.data?.columns ?? null;
  const { markets, views } = useMemo(() => boardCoins(read, board?.figuresOf ?? liveFigures, nowMs), [read, board, nowMs]);
  // Let quiet links expire if the last read could not be refreshed.
  const liveBoard = board?.board != null || nowMs - launchRead.dataUpdatedAt < TICKER_MOVERS_FRESH_MS;
  // One ticker for every tab, so the tabs row keeps its place across tabs.
  // With no trade yet the slot carries the market instead: the coins moving now, and on a board the
  // read answered with nothing on it, the one thing to do. Until that read answers it stays the empty
  // slot it is today, so a cue never asks for a coin while coins are on their way.
  const trade = tickerTrade(keptTrade, tapeNames);
  // A market event the lane feed found (a coin bonding, a buy rush...) holds the pill for its moment.
  const hint = useTickerHint();
  // Named even while a trade holds the slot: a trade landing under a finger hands the slot back to
  // the quiet row, which must still have its coins to show (it costs one pass over the rows in view).
  const movers = useMemo(() => (liveBoard ? tickerMovers(views) : []), [liveBoard, views]);
  const ticker = (
    <PhoneTicker
      buy={tradeHistory.latestTrade || !movers.length ? trade : null}
      hint={hint}
      names={tapeNames}
      fresh={tradeHistory.latestTrade !== null}
      movers={movers}
      moversWindow={LAUNCHES_WINDOW}
      nowMs={nowMs}
      startHref={launchRead.data && liveBoard && views.length === 0 ? LAUNCH_PATH : undefined}
    />
  );
  return { ticker, markets, tradeHistory };
}
