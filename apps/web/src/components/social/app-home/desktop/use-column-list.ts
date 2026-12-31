"use client";

/*
 * The lists a Launches column shows in place of a stage. Each hook reads only while its column is on the board.
 */
import { useMemo } from "react";

import { APP_HOME_COLUMNS, type AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_PAGE_MAX } from "@blast/core/modules/social/contracts/home.ts";
import { COLUMN_WORD } from "#web/components/blast-ui/blocks/home/launch-columns.ts";

import { homeCoinKey } from "../../coin-home/home-model.ts";
import { NEW_POSTS_POLL_MS } from "../../home/feed-freshness.ts";
import { followedOrder } from "../app-home-following.ts";
import { statKey, type Board } from "../app-home-live.ts";
import { launchReadIds } from "../LaunchFilters.tsx";
import type { Portfolio } from "../portfolio/use-portfolio.tsx";
import { useCoinRows, useFollowingRows, useKept } from "../use-following-rows.ts";
import type { HomeTradeHistory } from "../use-home-board.ts";
import { useHomeFreshness } from "../use-home-freshness.ts";
import { useRowFigures } from "../use-home-rows.ts";
import { useTrendingPage } from "../use-trending-page.ts";
import { followedFigure, rankFigure } from "./trending-rows.ts";

const WINDOW = "24h";
const NO_ROWS: readonly AppHomeCoin[] = [];

type Clock = Readonly<{ nowMs: number; tradeHistory: HomeTradeHistory }>;
type Feed = Clock & Readonly<{ live: boolean; trading: boolean }>;

/** One column's coins in its order, with what stands in for them while there are none. */
export type ColumnListRead = Pick<ReturnType<typeof useRowFigures>, "figuresOf" | "pops" | "observe"> & Readonly<{
  rows: readonly AppHomeCoin[];
  loading: boolean;
  failed: boolean;
  fetching: boolean;
  retry?: () => Promise<unknown>;
}>;

/** The coins a figure ranks, highest first; one without it is left out. */
function rankedBy(rows: readonly AppHomeCoin[], figure: (row: AppHomeCoin) => number | null): readonly AppHomeCoin[] {
  return rows.flatMap((row) => {
    const value = figure(row);
    return value !== null && value > 0 ? [{ row, value }] : [];
  }).toSorted((a, b) => b.value - a.value).map(({ row }) => row);
}

function useRankedPage(sort: "gainers" | "mostHeld", name: string, { live, trading }: Feed) {
  const page = useTrendingPage(WINDOW, sort, HOME_PAGE_MAX, live, trading, NEW_POSTS_POLL_MS);
  useHomeFreshness(name, page.data?.as_of, page.data !== undefined && page.retry !== undefined);
  return { page, state: { loading: page.loading, failed: page.failed, fetching: page.pending, retry: page.retry && (async () => { await page.retry?.(); }) } };
}

/** The coins that rose the most today, among the day's most traded. */
export function useMovers(feed: Feed): ColumnListRead {
  const { page, state } = useRankedPage("gainers", COLUMN_WORD.movers, feed);
  const { figuresOf, pops, observe } = useRowFigures(page.rows, { trending: true, window: WINDOW, nowMs: feed.nowMs, rankMetrics: page.rankMetrics, tradeHistory: feed.tradeHistory });
  return { ...state, figuresOf, pops, observe, rows: rankedBy(page.rows, (row) => rankFigure(row, figuresOf(row), "gainers", WINDOW, feed.nowMs)) };
}

/** The coins the most wallets hold: the public list, and the board's own, which holds the curves that list leaves out. */
export function useMostHeld(feed: Feed & Readonly<{ board: Board | null }>): ColumnListRead {
  const { page, state } = useRankedPage("mostHeld", COLUMN_WORD.holders, feed);
  const { board } = feed;
  const rows = useMemo(() => {
    const listed = [...page.rows, ...board ? APP_HOME_COLUMNS.flatMap((column) => board[column]) : []];
    return [...new Map(listed.toReversed().map((row) => [homeCoinKey(row), row])).values()];
  }, [board, page.rows]);
  const { figuresOf, pops, observe } = useRowFigures(rows, { trending: true, window: WINDOW, nowMs: feed.nowMs, tradeHistory: feed.tradeHistory });
  // The board alone would pass its short list off as the whole one.
  return { ...state, figuresOf, pops, observe, rows: state.loading || state.failed ? NO_ROWS : rankedBy(rows, (row) => figuresOf(row).holders) };
}

/** The coins you follow and the ones people you follow bought today, the most traded first. */
export function useFollowingColumn({ nowMs, tradeHistory }: Clock) {
  const read = useFollowingRows(WINDOW);
  const { figuresOf, pops, observe } = useRowFigures(read.all, { trending: true, window: WINDOW, nowMs, tradeHistory });
  const figure = (row: AppHomeCoin, by: string) => followedFigure(row, figuresOf(row), by, WINDOW, nowMs);
  const list: ColumnListRead = {
    rows: followedOrder(read.all, "trending", figure), figuresOf, pops, observe,
    loading: read.state === "loading", failed: read.state === "failed", fetching: read.fetching, retry: read.refetch,
  };
  return { list, gap: read.gap, missing: read.missing, error: read.error, why: read.state === "quiet" ? "quiet" as const : "none" as const };
}

/** What each held coin is worth decides its place, as in the portfolio. */
function byWorth(rows: readonly AppHomeCoin[], coins: Portfolio["coins"]): readonly AppHomeCoin[] {
  const place = new Map(coins?.map((coin, index) => [statKey(coin.coin_type), index]));
  const at = (row: AppHomeCoin) => place.get(statKey(row.coin_type)) ?? place.size;
  return rows.toSorted((a, b) => at(a) - at(b));
}

/** The coins you hold, the most valuable first. `empty`: the wallet was read and holds none. `unlisted`: how many of them the market cannot show. */
export function usePositionsColumn({ portfolio, nowMs, tradeHistory }: Clock & Readonly<{ portfolio: Pick<Portfolio, "positions" | "positionOwner" | "positionPresales" | "coins"> }>) {
  const { positions, positionOwner, positionPresales, coins } = portfolio;
  const known = typeof positions !== "string";
  const ids = launchReadIds(known ? positions : null, [positionPresales]).join();
  const wanted = useMemo(() => new Set(ids ? ids.split(",") : []), [ids]);
  const own = useCoinRows(wanted, WINDOW, known);
  // A trade reads the wallet and its coins again. The last list stays up until both answer.
  const kept = useKept(`${positionOwner}`, own.all, known && !own.loading);
  const { figuresOf, pops, observe } = useRowFigures(kept ?? NO_ROWS, { trending: true, window: WINDOW, nowMs, tradeHistory });
  const list: ColumnListRead = {
    rows: byWorth(kept ?? NO_ROWS, coins), figuresOf, pops, observe,
    loading: kept === null && positions !== "unavailable", failed: positions === "unavailable" || (known && own.failed), fetching: own.fetching,
    retry: known ? own.refetch : undefined,
  };
  return { list, empty: known && positions.size === 0, unlisted: known ? positions.size - wanted.size + own.missing.length : 0 };
}
