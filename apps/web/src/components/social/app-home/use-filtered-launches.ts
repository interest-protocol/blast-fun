"use client";

import { useQuery } from "@tanstack/react-query";

import { appHomeFilterParams, type AppHomeFilters, type AppHomeLaneFilter } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { APP_HOME_COLUMNS, APP_HOME_LAUNCHES_WINDOW, appHomePath, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useDebouncedValue } from "#web/lib/use-debounced-value.ts";

import type { LaneChoice, PhoneChoices } from "./app-home-model.ts";
import { useHomeFreshness } from "./use-home-freshness.ts";
import { filteredLaunchesQuery } from "./app-home-client.ts";
import { exclusiveLanes, liveBoard, withLiveRaises, type Board } from "./app-home-live.ts";
import { hasCurrentHomeLane, type useHomeBoard } from "./use-home-board.ts";

/** A lane's saved choice as the API's filter: Launches filters only inside each lane (one set per lane, phone and desktop). */
function launchFilter(column: AppHomeColumn, choice: LaneChoice): AppHomeLaneFilter {
  const number = (key: string) => {
    const value = Number(choice.rows[key]);
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  };
  const age = number("win");
  const progress = number("prog");
  const last = number("last");
  return {
    min_cap: number("mcMin"),
    max_cap: number("mcMax"),
    min_volume: number("vol"),
    min_liquidity: number("liq"),
    min_holders: number("hold"),
    verified: choice.known ? 1 : undefined,
    age_minutes: age === undefined ? undefined : Math.min(age, 43_200),
    progress_bps: column === "graduating" && progress !== undefined ? Math.min(progress * 100, 10_001) : undefined,
    trade_seconds: column === "graduated" && last !== undefined ? Math.min(last, 86_400) : undefined,
  };
}

type BoardRead = Pick<ReturnType<typeof useHomeBoard>, "board" | "live" | "read" | "stats">;

export function useFilteredLaunches({ board, live, read: boardRead, stats }: BoardRead, choices: PhoneChoices, personalKey: string, nowMs: number) {
  const client = useAppQueryClient();
  const filters: AppHomeFilters = Object.fromEntries(APP_HOME_COLUMNS.map((column) => {
    const filter = launchFilter(column, choices[column]);
    return [column, Object.fromEntries(Object.entries(filter).filter(([, value]) => Number.isFinite(value)))];
  }));
  const params = appHomeFilterParams(filters);
  const base = appHomePath(APP_HOME_LAUNCHES_WINDOW, { dexSides: true, liveMetrics: true });
  const path = params.size > 0 ? `${base}&${params}` : "";
  const settled = useDebouncedValue(path, 250);
  const read = useQuery({ ...filteredLaunchesQuery(path), enabled: !!path && path === settled }, client);
  const data = read.data;
  useHomeFreshness("Filtered launches", path ? data?.as_of : null);
  // A retry of the same filter keeps the live fallback until a filtered answer succeeds.
  const failed = !!path && path === settled && (read.isError || (!data && read.errorUpdatedAt > 0));
  const isFiltered = (column: AppHomeColumn) => Object.keys(filters[column] ?? {}).length > 0;
  const activeFilters = Object.fromEntries(Object.entries(filters).filter(([, filter]) => Object.keys(filter).length > 0));
  const resolved = data && liveBoard(withLiveRaises(data.columns, board), [], stats, nowMs, activeFilters);
  const currentBoardRows = (column: AppHomeColumn) => hasCurrentHomeLane(boardRead, live, column) ? board?.[column] : undefined;
  const lanes = Object.fromEntries(APP_HOME_COLUMNS.map((column) => {
    // Use current order for inactive lanes. A filtered Graduated lane needs the server's own predicates.
    if (!isFiltered(column)) return [column, currentBoardRows(column) ?? resolved?.[column] ?? board?.[column] ?? null];
    if (!data || !resolved) return [column, failed ? board?.[column] ?? null : null];
    return [column, column === "graduated" ? data.columns.graduated : resolved[column]];
  })) as Record<AppHomeColumn, Board[AppHomeColumn] | null>;

  const status = (column: AppHomeColumn) => {
    const active = isFiltered(column);
    const current = !!data || (!active && currentBoardRows(column) !== undefined);
    return {
      active,
      current,
      failed: active ? failed : !current && boardRead.isError,
      stale: active && failed && !!data,
      fetching: active ? read.isFetching : boardRead.fetchStatus !== "idle",
      retry: active ? read.refetch : boardRead.refetch,
    };
  };
  // A new filter or fallback starts a new ranking.
  const rankKey = (column: AppHomeColumn) =>
    JSON.stringify([personalKey, filters[column], isFiltered(column) && failed && !data]);
  return { rankKey, lanes: data ? exclusiveLanes(lanes) : lanes, status, filters: activeFilters as AppHomeFilters };
}
