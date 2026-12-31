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

const isSet = (filter: AppHomeLaneFilter | undefined) => Object.keys(filter ?? {}).length > 0;

/** Without what the API learns with blast-fun #1934: liquidity, and age past a week or outside New. Delete this once that is live. */
function everyServersFilters(filters: AppHomeFilters): AppHomeFilters {
  return Object.fromEntries(APP_HOME_COLUMNS.map((column) => [column, Object.fromEntries(Object.entries(filters[column] ?? {})
    .filter(([field, value]) => field === "age_minutes" ? column === "new" && value <= 10_080 : field !== "min_liquidity"))]));
}

/** Each API filter as the lane's own chip names it (`laneFiltersOn`). */
const CHIP_KEYS: Readonly<Record<string, string>> = {
  min_cap: "mc", max_cap: "mc", min_volume: "vol", min_liquidity: "liq", min_holders: "hold", verified: "known",
  age_minutes: "win", progress_bps: "prog", trade_seconds: "last",
};

type BoardRead = Pick<ReturnType<typeof useHomeBoard>, "board" | "live" | "read" | "stats">;

/** The filtered read of these choices, and what it did not go by. Every caller with the same choices shares one request. */
export function useFilteredRead(choices: PhoneChoices) {
  const client = useAppQueryClient();
  const filters: AppHomeFilters = Object.fromEntries(APP_HOME_COLUMNS.map((column) => {
    const filter = launchFilter(column, choices[column]);
    return [column, Object.fromEntries(Object.entries(filter).filter(([, value]) => Number.isFinite(value)))];
  }));
  const pathOf = (asked: AppHomeFilters) => {
    const params = appHomeFilterParams(asked);
    return params.size > 0 ? `${appHomePath(APP_HOME_LAUNCHES_WINDOW, { dexSides: true, liveMetrics: true })}&${params}` : "";
  };
  const known = everyServersFilters(filters);
  const path = pathOf(filters);
  const settled = useDebouncedValue(path, 250);
  const read = useQuery({ ...filteredLaunchesQuery(path, pathOf(known)), enabled: !!path && path === settled }, client);
  const data = read.data?.home;
  // A retry of the same filter keeps the live fallback until a filtered answer succeeds.
  const failed = !!path && path === settled && (read.isError || (!data && read.errorUpdatedAt > 0));
  // What the rows go by: nothing after a failure with no answer to keep.
  const answered = read.data && !read.data.whole ? known : failed && !data ? {} : filters;
  const notApplied = (column: AppHomeColumn): ReadonlySet<string> => new Set(Object.keys(filters[column] ?? {})
    .flatMap((field) => field in (answered[column] ?? {}) ? [] : CHIP_KEYS[field] ?? []));
  return { read, path, filters, answered, data, failed, notApplied };
}

export function useFilteredLaunches({ board, live, read: boardRead, stats }: BoardRead, choices: PhoneChoices, personalKey: string, nowMs: number) {
  const { read, path, filters, answered, data, failed, notApplied } = useFilteredRead(choices);
  const leftOut = (column: AppHomeColumn) => !!data && notApplied(column).size > 0;
  useHomeFreshness("Filtered launches", path ? data?.as_of : null);
  const isFiltered = (column: AppHomeColumn) => isSet(filters[column]);
  const activeFilters = Object.fromEntries(Object.entries(answered).filter(([, filter]) => isSet(filter)));
  const resolved = data && liveBoard(withLiveRaises(data.columns, board), [], stats, nowMs, activeFilters);
  const currentBoardRows = (column: AppHomeColumn) => hasCurrentHomeLane(boardRead, live, column) ? board?.[column] : undefined;
  const lanes = Object.fromEntries(APP_HOME_COLUMNS.map((column) => {
    // Use current order for inactive lanes. A filtered Graduated lane needs the server's own predicates.
    if (!isFiltered(column)) return [column, currentBoardRows(column) ?? resolved?.[column] ?? board?.[column] ?? null];
    if (data && !isSet(answered[column])) return [column, board?.[column] ?? null];
    if (!data || !resolved) return [column, failed ? board?.[column] ?? null : null];
    return [column, column === "graduated" ? data.columns.graduated : resolved[column]];
  })) as Record<AppHomeColumn, Board[AppHomeColumn] | null>;

  const status = (column: AppHomeColumn) => {
    const active = isFiltered(column);
    const current = !!data || (!active && currentBoardRows(column) !== undefined);
    return {
      active,
      current,
      failed: active ? failed || leftOut(column) : !current && boardRead.isError,
      stale: active && failed && !!data,
      /** The chips the rows do not go by. */
      notApplied: notApplied(column),
      /** Some of its filters are on. */
      partly: active && !failed && leftOut(column) && isSet(answered[column]),
      fetching: active ? read.isFetching : boardRead.fetchStatus !== "idle",
      retry: active ? read.refetch : boardRead.refetch,
    };
  };
  // A new filter or fallback starts a new ranking.
  const rankKey = (column: AppHomeColumn) =>
    JSON.stringify([personalKey, filters[column], isFiltered(column) && failed && !data, leftOut(column)]);
  return { rankKey, lanes: data ? exclusiveLanes(lanes) : lanes, status, filters: activeFilters as AppHomeFilters };
}
