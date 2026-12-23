"use client";

import { useMemo, useState } from "react";

import type { AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { APP_HOME_COLUMNS, APP_HOME_LAUNCHES_WINDOW, type AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";

import { statKey } from "./app-home-live";
import { HomeRetry } from "./HomeRetry";
import type { LaunchSelection } from "./LaunchFilters";
import { coinsPastLanes, withCoinsPastLanes } from "./personal-lanes";
import { useCoinRows } from "./use-following-rows";
import type { HomeLanes, HomeTradeHistory, useHomeBoard } from "./use-home-board";
import { useRowFigures } from "./use-home-rows";

const NOBODY: ReadonlySet<string> = new Set();
const LOADING: HomeLanes = Object.freeze({ new: [], graduating: [], graduated: [] });

type LaneBoard = Pick<ReturnType<typeof useHomeBoard>, "figuresOf"> & Readonly<{ pops: ReturnType<typeof useHomeBoard>["trades"]["pops"] }>;

/**
 * The lanes with Positions and Following applied to every coin, not only to the twenty each lane carries: the
 * viewer's other coins are read by id, with their own live figures. Reads nothing while both switches are off.
 */
export function usePersonalLanes(selection: LaunchSelection, filtered: Readonly<{ lanes: HomeLanes; filters: AppHomeFilters }>, board: LaneBoard,
  { nowMs, tradeHistory }: Readonly<{ nowMs: number; tradeHistory?: HomeTradeHistory }>) {
  const own = useCoinRows(selection.members ?? NOBODY, APP_HOME_LAUNCHES_WINDOW, selection.members !== null);
  // A buy changes the ids and starts a new read: the same selection keeps its last rows until that answers.
  const [last, setLast] = useState<Readonly<{ key: string; rows: readonly AppHomeCoin[] }> | null>(null);
  if (!own.loading && (last?.key !== selection.key || last.rows !== own.all)) setLast({ key: selection.key, rows: own.all });
  const loading = own.loading && last?.key !== selection.key;
  const read = own.loading && last && !loading ? last.rows : own.all;
  const past = coinsPastLanes(filtered.lanes, read, filtered.filters, nowMs);
  const key = APP_HOME_COLUMNS.flatMap((column) => past[column].map((row) => statKey(row.coin_type))).join();
  // The same coins in a new array would subscribe their prices again on every tick.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => APP_HOME_COLUMNS.flatMap((column) => past[column]), [key, read]);
  const live = useRowFigures(rows, { window: APP_HOME_LAUNCHES_WINDOW, nowMs, tradeHistory });
  const added = useMemo(() => new Set(rows.map((row) => statKey(row.coin_type))), [rows]);
  const waiting = selection.waiting || loading;
  const personal: LaunchSelection = {
    ...selection, waiting,
    notice: selection.notice ?? (own.failed ? <HomeRetry failed fetching={own.fetching} name="your other coins" onRetry={own.refetch} /> : null),
  };
  return {
    personal,
    // Rows wait for the whole answer, so none moves under the pointer when the rest lands.
    lanes: loading ? LOADING : withCoinsPastLanes(selection.filter(filtered.lanes), past),
    figuresOf: (coin: AppHomeCoin) => added.has(statKey(coin.coin_type)) ? live.figuresOf(coin) : board.figuresOf(coin),
    pops: rows.length > 0 ? new Map([...board.pops, ...live.pops]) : board.pops,
  };
}
