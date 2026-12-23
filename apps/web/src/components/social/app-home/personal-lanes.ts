import { matchesAppHomeLaneFilter, appHomeFilterFacts, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { APP_HOME_COLUMNS, compareBondingProgress, compareNewProgress, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { blastV1Coin } from "@blast/core/modules/social/portfolio/core-coins.ts";

import { followingColumn } from "./app-home-following.ts";
import { statKey } from "./app-home-live.ts";
import type { HomeLanes } from "./use-home-board.ts";

/** The lane a coin read by its id belongs on, or none: a listed coin that never launched here, or a curve with no known target. */
function laneOf(row: AppHomeCoin): AppHomeColumn | null {
  const column = followingColumn(row);
  if (column === "graduated") return row.launch_id !== null || row.presale_id !== null || blastV1Coin(row.coin_type) ? column : null;
  return row.curve && row.progress_bps !== null ? column : null;
}

const position = (row: AppHomeCoin) => ({ coinType: row.coin_type, progressBps: row.progress_bps, launchedMs: row.launched_ms ?? row.opened_ms ?? null });

const ORDER: Readonly<Record<AppHomeColumn, (a: AppHomeCoin, b: AppHomeCoin) => number>> = {
  new: (a, b) => compareNewProgress(position(a), position(b)),
  graduating: (a, b) => compareBondingProgress(position(a), position(b)),
  graduated: (a, b) => Number(b.volume_usd) - Number(a.volume_usd),
};

/**
 * The viewer's own coins (`own`, read by id) that the lanes left out, by lane. A lane carries its first twenty
 * coins only, so Positions and Following would miss every coin past them.
 */
export function coinsPastLanes(lanes: HomeLanes, own: readonly AppHomeCoin[], filters: AppHomeFilters, nowMs: number): Readonly<Record<AppHomeColumn, readonly AppHomeCoin[]>> {
  const shown = new Set(APP_HOME_COLUMNS.flatMap((column) => lanes[column]?.map((row) => statKey(row.coin_type)) ?? []));
  const past: Record<AppHomeColumn, AppHomeCoin[]> = { new: [], graduating: [], graduated: [] };
  for (const row of own) {
    const column = shown.has(statKey(row.coin_type)) ? null : laneOf(row);
    if (column && matchesAppHomeLaneFilter(filters[column], appHomeFilterFacts(row), nowMs)) past[column].push(row);
  }
  for (const column of APP_HOME_COLUMNS) past[column].sort(ORDER[column]);
  return past;
}

/** The lanes with those coins after their own: they rank below the lane's first twenty. A lane still loading stays so. */
export function withCoinsPastLanes(lanes: HomeLanes, past: ReturnType<typeof coinsPastLanes>): HomeLanes {
  const join = (column: AppHomeColumn) => lanes[column] && past[column].length > 0 ? [...lanes[column], ...past[column]] : lanes[column];
  return { new: join("new"), graduating: join("graduating"), graduated: join("graduated") };
}
