"use client";

/*
 * Movers and Most holders: the lists one figure ranks, as Trending shows them and as a Launches column does.
 */
import { useMemo } from "react";

import { APP_HOME_COLUMNS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_PAGE_MAX } from "@blast/core/modules/social/contracts/home.ts";
import { orderLabel, TRENDING_LISTS, type RankedListKey } from "#web/components/blast-ui/blocks/home/trending-orders.ts";

import { homeCoinKey } from "../coin-home/home-model.ts";
import { NEW_POSTS_POLL_MS } from "../home/feed-freshness.ts";
import type { TrendingWindow } from "./app-home-model.ts";
import { rankFigure } from "./desktop/trending-rows.ts";
import type { HomeTradeHistory } from "./use-home-board.ts";
import { useHomeFreshness } from "./use-home-freshness.ts";
import { useRowFigures } from "./use-home-rows.ts";
import { useTrendingPage } from "./use-trending-page.ts";

const NO_ROWS: readonly AppHomeCoin[] = [];

export type ListClock = Readonly<{ nowMs: number; tradeHistory: HomeTradeHistory }>;
export type ListFeed = ListClock & Readonly<{ live: boolean; trading: boolean }>;
/** The launch board's coins, which hold the curves the public Most holders list leaves out. */
export type BoardLanes = Readonly<Record<AppHomeColumn, readonly AppHomeCoin[]>>;

/** One list's coins in its order, with what stands in for them while there are none. */
export type ListRead = Pick<ReturnType<typeof useRowFigures>, "figuresOf" | "pops" | "observe"> & Readonly<{
  rows: readonly AppHomeCoin[];
  loading: boolean;
  failed: boolean;
  fetching: boolean;
  retry?: () => Promise<unknown>;
}>;

/** The coins a figure ranks, highest first; one without it is left out. */
export function rankedBy(rows: readonly AppHomeCoin[], figure: (row: AppHomeCoin) => number | null): readonly AppHomeCoin[] {
  return rows.flatMap((row) => {
    const value = figure(row);
    return value !== null && value > 0 ? [{ row, value }] : [];
  }).toSorted((a, b) => b.value - a.value).map(({ row }) => row);
}

/** Each coin once, as the public list has it, then the board's own. */
function withBoard(listed: readonly AppHomeCoin[], board: BoardLanes): readonly AppHomeCoin[] {
  const all = [...listed, ...APP_HOME_COLUMNS.flatMap((column) => board[column])];
  return [...new Map(all.toReversed().map((row) => [homeCoinKey(row), row])).values()];
}

/**
 * Movers: the coins that rose the most over `window`, among its fifty most traded. Most holders: the coins the most
 * wallets hold, from the public list and the board. Either reads one page that every viewer shares,
 * which renews itself by the clock.
 */
export function useRankedList(list: RankedListKey, window: TrendingWindow, { live, trading, nowMs, tradeHistory, board }: ListFeed & Readonly<{ board: BoardLanes | null }>) {
  const page = useTrendingPage(window, list, HOME_PAGE_MAX, live, trading, NEW_POSTS_POLL_MS);
  const name = orderLabel(TRENDING_LISTS, list);
  useHomeFreshness(name, page.data?.as_of, page.data !== undefined && page.retry !== undefined);
  const byHolders = list === "mostHeld";
  // The board alone would pass its short list off as the whole one.
  const settled = !page.loading && !page.failed;
  const coins = useMemo(() => !settled ? NO_ROWS : byHolders && board ? withBoard(page.rows, board) : page.rows, [board, byHolders, page.rows, settled]);
  const figures = useRowFigures(coins, { trending: true, window, nowMs, rankMetrics: page.rankMetrics, tradeHistory });
  const { figuresOf } = figures;
  return {
    ...figures, name, waiting: page.waiting,
    rows: rankedBy(coins, (row) => rankFigure(row, figuresOf(row), list, window, nowMs)),
    loading: page.loading, failed: page.failed, fetching: page.pending,
    refetch: page.refetch,
    retry: page.retry && (async () => { await page.retry?.(); }),
  } satisfies ListRead & Readonly<Record<string, unknown>>;
}
