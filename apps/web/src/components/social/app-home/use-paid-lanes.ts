"use client";

import { useMemo } from "react";

import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { usePaidKeys } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";

import { homeCoinKey } from "../coin-home/home-model";
import type { LaunchSelection } from "./LaunchFilters";
import type { LiveStats } from "./app-home-live";
import { quietLanes } from "./quiet-lanes";
import { markedCoins, seatPaidCoins, type Seated } from "./paid-places";
import type { useFilteredLaunches } from "./use-filtered-launches";
import type { HomeLanes, useHomeBoard } from "./use-home-board";

/**
 * The lanes as a quiet day fills them (`quietLanes`), with their paid places, and the coins that hold one. A paid coin
 * goes back to its own place the moment its time ends, without a read. A lane the trader filtered, Positions and
 * Following keep their own order, as on Trending.
 */
export function usePaidLanes(lanes: HomeLanes, { coins, until, clockMs }: ReturnType<typeof useHomeBoard>["paid"],
  { members }: Pick<LaunchSelection, "members">, status: ReturnType<typeof useFilteredLaunches>["status"], stats: LiveStats, nowMs: number) {
  const live = usePaidKeys(until, clockMs);
  const open = (column: AppHomeColumn) => members === null && !status(column).active;
  return seatPaidCoins(quietLanes(lanes, stats, nowMs, open, live), coins.filter(({ coin }) => live.has(homeCoinKey(coin))), open);
}

/** The coins to mark. The lanes are new on every frame; this set changes only with its coins, and the rows read it from context. */
export function usePaidMarks(seated: Seated, shown: HomeLanes): ReadonlySet<string> {
  const marked = JSON.stringify(markedCoins(seated, shown));
  return useMemo(() => new Set(JSON.parse(marked) as string[]), [marked]);
}
