"use client";

import { useQuery } from "@tanstack/react-query";

import { appHomeFilterParams, type AppHomeFilters, type AppHomeLaneFilter } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { APP_HOME_COLUMNS, APP_HOME_LAUNCHES_WINDOW, appHomePath, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { capNumber } from "#web/components/blast-ui/blocks/home/dollar-text.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useDebouncedValue } from "#web/lib/use-debounced-value.ts";

import { NO_TAB_FILTER, type LaneChoice, type PhoneChoices, type TabFilter } from "./app-home-model.ts";
import { filteredLaunchesQuery } from "./app-home-client.ts";
import type { Board } from "./app-home-live.ts";
import { hasCurrentHomeLane, type useHomeBoard } from "./use-home-board.ts";

function combineBounds(global: number | null, lane: number | undefined, intersect: (a: number, b: number) => number) {
  if (global === null) return lane;
  return lane === undefined ? global : intersect(global, lane);
}

function launchFilter(column: AppHomeColumn, choice: LaneChoice, tab: TabFilter): AppHomeLaneFilter {
  const number = (key: string) => {
    const value = Number(choice.rows[key]);
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  };
  const age = number("win");
  const progress = number("prog");
  const last = number("last");
  return {
    min_cap: combineBounds(capNumber(tab.ranges.mc?.min), number("mcMin"), Math.max),
    max_cap: combineBounds(capNumber(tab.ranges.mc?.max), number("mcMax"), Math.min),
    min_holders: number("hold"),
    min_volume: capNumber(tab.ranges.vol?.min) ?? undefined,
    max_volume: capNumber(tab.ranges.vol?.max) ?? undefined,
    verified: tab.verified || (column === "new" && choice.known) ? 1 : undefined,
    age_minutes: column === "new" && age !== undefined ? Math.min(age, 10_080) : undefined,
    progress_bps: column === "graduating" && progress !== undefined ? Math.min(progress * 100, 10_001) : undefined,
    trade_seconds: column === "graduated" && last !== undefined ? Math.min(last, 86_400) : undefined,
  };
}

type BoardRead = Pick<ReturnType<typeof useHomeBoard>, "board" | "live" | "read">;

export function useFilteredLaunches({ board, live, read: boardRead }: BoardRead, choices: PhoneChoices, tab = NO_TAB_FILTER) {
  const client = useAppQueryClient();
  const filters: AppHomeFilters = Object.fromEntries(APP_HOME_COLUMNS.map((column) => {
    const filter = launchFilter(column, choices[column], tab);
    return [column, Object.fromEntries(Object.entries(filter).filter(([, value]) => Number.isFinite(value)))];
  }));
  const params = appHomeFilterParams(filters);
  const base = appHomePath(APP_HOME_LAUNCHES_WINDOW, { liveMetrics: true });
  const path = params.size > 0 ? `${base}&${params}` : "";
  const settled = useDebouncedValue(path, 250);
  const read = useQuery({ ...filteredLaunchesQuery(path), enabled: !!path && path === settled }, client);
  const data = read.data;
  // A retry of the same filter keeps the live fallback until a filtered answer succeeds.
  const failed = !!path && path === settled && (read.isError || (!data && read.errorUpdatedAt > 0));
  const isFiltered = (column: AppHomeColumn) => Object.keys(filters[column] ?? {}).length > 0;
  // The three response lanes share eligibility and de-duplication, so install them together.
  // On the first read, only lanes with an active filter show a loading state.
  const lanes = data?.columns ?? Object.fromEntries(APP_HOME_COLUMNS.map((column) => [
    column, isFiltered(column) && !failed ? null : board?.[column] ?? null,
  ])) as Record<AppHomeColumn, Board[AppHomeColumn] | null>;

  const status = (column: AppHomeColumn) => {
    const active = isFiltered(column);
    const current = !!data || (!active && board !== null && hasCurrentHomeLane(boardRead, live, column));
    return {
      active,
      current,
      failed: active ? failed : !current && boardRead.isError,
      stale: active && failed && !!data,
      fetching: active ? read.isFetching : boardRead.fetchStatus !== "idle",
      retry: active ? read.refetch : boardRead.refetch,
    };
  };
  return { holdKey: data ? `${path}:${read.dataUpdatedAt}` : path, lanes, status };
}
