"use client";

import { useEffect, useState } from "react";

import { APP_HOME_COLUMNS, type AppHome as AppHomeRead, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { useOwnTrades, type OwnTrade } from "#web/components/blast-feel/trade-show.ts";
import type { BoardRankCoin } from "#web/components/blast-ui/blocks/home/board/board-seats.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";

import { statKey, type LiveStat, type Trail } from "../app-home-live.ts";
import type { LiveFigures } from "../app-home-model.ts";
import { holdingUsd } from "../desktop/desktop-home-model.ts";
import { useLaunchFilters } from "../LaunchFilters.tsx";
import { usePortfolio, type Portfolio, type PortfolioInput } from "../portfolio/index.ts";
import { useHomeBoard, useHomeTradeHistory } from "../use-home-board.ts";
import { useQuickBuyState } from "../use-home-controller.ts";
import { usePayBalances } from "../use-home-rows.ts";
import { usePersonalLanes } from "../use-personal-lanes.tsx";
import { boardRankCoin, soldOut, worthOf } from "./board-coin.ts";
import type { BoardRow } from "./LiveSquare.tsx";

/** The first squares wait this long for live figures and your coins, so they do not move a moment later. */
const FIRST_WAIT_MS = 2_000;
const NO_LISTS = { new: null, graduating: null, graduated: null } as const;
const NO_FILTERS = {};
const uncovered = () => false;

export type BoardInput = Pick<PortfolioInput, "quick" | "quickBuys" | "tap"> & Readonly<{
  /** Home's first page of launches, and when it was read. */
  initial: AppHomeRead | null;
  initialAt: number;
  /** When the board was opened: its clock starts there. */
  openedMs: number;
}>;

/** True from the moment there is a board worth showing: live and with your coins in it, or as it is after a short wait. */
function useFirstBoard(known: boolean, complete: boolean): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), FIRST_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const [shown, setShown] = useState(false);
  if (!shown && known && (late || complete)) setShown(true);
  return shown;
}

type Live = Readonly<{
  lists: Readonly<Record<AppHomeColumn, readonly AppHomeCoin[] | null>> | null;
  figuresOf: (coin: AppHomeCoin) => LiveFigures;
  statOf: (id: string) => LiveStat | undefined;
  trails: ReadonlyMap<string, Trail>;
  /** What you hold, by coin. */
  holdings: ReadonlyMap<string, PortfolioCoin>;
  nowMs: number;
}>;

/** Every coin the board can show, by its key. A coin that moves on can be in two lists for a moment: the later one is right. */
function boardRows({ lists, figuresOf, statOf, trails, holdings, nowMs }: Live): ReadonlyMap<string, BoardRow> {
  const rows = new Map<string, BoardRow>();
  for (const column of APP_HOME_COLUMNS) {
    for (const row of lists?.[column] ?? []) {
      const id = statKey(row.coin_type);
      const figures = figuresOf(row);
      const stat = statOf(id);
      const held = holdings.get(id);
      const worth = worthOf(row, figures, stat);
      const rank = boardRankCoin(row, column, { figures, stat, worth, mine: held ? holdingUsd(held) ?? 0 : null, nowMs });
      if (rank) rows.set(rank.key, { row, column, figures, trail: trails.get(id), held, worth, rank });
    }
  }
  return rows;
}

/** Coins you are trading: they keep their square until the trade is done and has said so. */
function tradedCoins(rows: ReadonlyMap<string, BoardRow>, buying: ReadonlySet<string>, trades: readonly OwnTrade[], quickSell: Portfolio["quickSell"]): ReadonlySet<string> {
  const shown = new Set(trades.map(({ coin }) => coin));
  const traded = [...rows].filter(([key, { row, held }]) => {
    const sell = held && quickSell(row);
    return buying.has(key) || shown.has(statKey(row.coin_type)) || sell?.busy || sell?.pending;
  });
  return new Set(traded.map(([key]) => key));
}

/**
 * The board's coins as they are now: Home's three lists, on the same reads and the same live feed, and the other coins
 * you hold that were launched here. With them your money and what is on its way.
 */
export function useBoardCoins({ initial, initialAt, openedMs, quick, quickBuys, tap }: BoardInput, guest: boolean, signIn: () => void) {
  const nowMs = useNow(openedMs, 30_000);
  // Home shows no trades while a dialog covers it. The board is that dialog, and its squares do.
  const tradeHistory = { ...useHomeTradeHistory(), covered: uncovered };
  const home = useHomeBoard({ initial, initialAt, nowMs, followed: APP_HOME_COLUMNS, tradeHistory });
  const { board, live, stats, figuresOf } = home;
  const balances = usePayBalances();
  const portfolio = usePortfolio({ quick, quickBuys, tap, balances, trading: true, rowTrades: true, filterPositions: true, board: { board, figuresOf, nowMs } });
  const positions = useLaunchFilters({ signedOut: guest, onlyHeld: !guest, onlyFollowed: false }, portfolio, signIn);
  // Every coin stays, held or not: the switch only brings in the held ones that Home's lists leave out.
  const own = usePersonalLanes({ ...positions, filter: (lanes) => lanes }, { lanes: board ?? NO_LISTS, filters: NO_FILTERS },
    { figuresOf, observe: home.observe, pops: home.trades.pops }, { nowMs, tradeHistory });
  const { waiting } = own.personal;
  const { quickSell } = portfolio;
  const held = portfolio.coins?.filter((coin) => !soldOut(coin, quickSell(coin.coin_type)));

  const rows = boardRows({
    lists: waiting ? board : own.lanes, figuresOf: own.figuresOf, statOf: (id) => stats.get(id) ?? own.stats.get(id), trails: live.trails,
    holdings: new Map(held?.map((coin) => [statKey(coin.coin_type), coin] as const)), nowMs,
  });
  const keep = tradedCoins(rows, useQuickBuyState(quickBuys).busy, useOwnTrades(portfolio.address ?? ""), quickSell);

  const shown = useFirstBoard(board !== null, (!("laneReady" in live) || live.laneReady) && (guest || !waiting));
  const failed = board === null && home.read.isError;
  let coins: readonly BoardRankCoin[] | null = null;
  if (shown) coins = Array.from(rows.values(), ({ rank }) => rank);
  else if (failed) coins = [];
  return {
    nowMs, rows, coins, keep, portfolio, balances, pops: own.pops, observe: own.observe, priceStatus: home.priceStatus, announcement: home.announcement,
    /** The coins you hold are still being read, or could not be. */
    waiting, unread: portfolio.positions === "unavailable",
    /** There is no list at all. */
    failed, fetching: home.read.isFetching, refetch: () => home.read.refetch(),
  };
}
