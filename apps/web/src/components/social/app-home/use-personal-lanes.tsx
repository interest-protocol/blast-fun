"use client";

import { useMemo, useState } from "react";

import type { AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { APP_HOME_LAUNCHES_WINDOW, type AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_TRENDING_WINDOWS, HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";

import { statKey } from "./app-home-live";
import { windowHasTrades } from "./home-coin-view";
import { HomeRetry } from "./HomeRetry";
import type { LaunchSelection } from "./LaunchFilters";
import { coinsPastLanes, withCoinsPastLanes } from "./personal-lanes";
import { useCoinRows } from "./use-following-rows";
import type { HomeLanes, HomeTradeHistory, useHomeBoard } from "./use-home-board";
import { useRowFigures } from "./use-home-rows";

const LOADING: HomeLanes = Object.freeze({ new: [], graduating: [], graduated: [] });

type Board = ReturnType<typeof useHomeBoard>;
type Kept = Readonly<{ key: string; rows: readonly AppHomeCoin[] }>;

/** One row ref for both lists' visibility, or none when neither needs it. */
function useBothObservers(board: Board["observe"], own: Board["observe"]): Board["observe"] {
  return useMemo(() => {
    if (!board || !own) return board ?? own;
    return (node) => {
      const stops = [board(node), own(node)];
      return () => stops.forEach((stop) => stop?.());
    };
  }, [board, own]);
}

/**
 * The lanes with Positions and Following applied to every coin, not only to the twenty each lane carries: the
 * viewer's other coins are read by id, with their own live figures. Reads nothing while both switches are off.
 */
export function usePersonalLanes(selection: LaunchSelection, filtered: Readonly<{ lanes: HomeLanes; filters: AppHomeFilters }>,
  board: Pick<Board, "figuresOf" | "observe"> & Readonly<{ pops: Board["trades"]["pops"] }>,
  { nowMs, tradeHistory }: Readonly<{ nowMs: number; tradeHistory?: HomeTradeHistory }>) {
  const { key: selected, members, readIds } = selection;
  const own = useCoinRows(readIds, APP_HOME_LAUNCHES_WINDOW, members !== null);
  // A trade changes the ids and starts a new read: the same selection keeps its last rows until that answers.
  const [kept, setKept] = useState<Kept | null>(null);
  const settled = members !== null && !own.loading;
  if (settled && (kept?.key !== selected || kept.rows !== own.all)) setKept({ key: selected, rows: own.all });
  const mine = kept?.key === selected ? kept.rows : null;
  const read = settled ? own.all : mine;
  const loading = members !== null && read === null;

  const past = coinsPastLanes(filtered.lanes, read ?? [], members);
  const keys = past.map((row) => statKey(row.coin_type)).join();
  // The same coins in a new array would subscribe their prices again on every tick.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => past, [keys, read]);
  // A long list streams the rows in view, so the one on screen always has its price.
  const live = useRowFigures(rows, { trending: true, window: APP_HOME_LAUNCHES_WINDOW, nowMs, tradeHistory });
  const added = useMemo(() => new Set(rows.map((row) => statKey(row.coin_type))), [rows]);
  const observe = useBothObservers(board.observe, live.observe);
  const tradedWithin = (coin: AppHomeCoin, seconds: number) => HOME_TRENDING_WINDOWS.some((window) =>
    HOME_WINDOW_MS[window] <= seconds * 1_000 && windowHasTrades(coin, live.figuresOf(coin, window), window, nowMs) === true);

  const personal: LaunchSelection = {
    ...selection, waiting: selection.waiting || loading,
    notice: selection.notice ?? (own.failed ? <HomeRetry failed fetching={own.fetching} name="your other coins" onRetry={own.refetch} /> : null),
  };
  return {
    personal, observe,
    // Rows wait for the whole answer, so none moves under the pointer when the rest lands.
    lanes: loading ? LOADING : withCoinsPastLanes(selection.filter(filtered.lanes), rows, { filters: filtered.filters, stats: live.stats, nowMs, tradedWithin }),
    figuresOf: (coin: AppHomeCoin) => added.has(statKey(coin.coin_type)) ? live.figuresOf(coin) : board.figuresOf(coin),
    pops: rows.length > 0 ? new Map([...board.pops, ...live.pops]) : board.pops,
  };
}
