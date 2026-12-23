import { appHomeFilterFacts, matchesAppHomeLaneFilter, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { APP_HOME_COLUMNS, compareBondingProgress, compareNewProgress, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { blastV1Coin } from "@blast/core/modules/social/portfolio/core-coins.ts";

import { livePosition, statKey, type LiveStats } from "./app-home-live.ts";
import type { HomeLanes } from "./use-home-board.ts";

type Placed = NonNullable<ReturnType<typeof livePosition>>;

/** Whether the coin launched here. The by-id read also answers for listed coins, such as SUI, which no lane shows. */
const launchedHere = (row: AppHomeCoin) => row.launch_id !== null || row.presale_id !== null || blastV1Coin(row.coin_type) !== undefined;

const progressOf = ({ coin, progressBps }: Placed) => ({ coinType: coin.coin_type, progressBps, launchedMs: coin.launched_ms ?? coin.opened_ms ?? null });

const ORDER: Readonly<Record<AppHomeColumn, (a: Placed, b: Placed) => number>> = {
  new: (a, b) => compareNewProgress(progressOf(a), progressOf(b)),
  graduating: (a, b) => compareBondingProgress(progressOf(a), progressOf(b)),
  graduated: (a, b) => Number(b.coin.volume_usd) - Number(a.coin.volume_usd),
};

/**
 * The viewer's own coins (`own`, read by id) that no lane shows. A lane carries its first twenty coins only, so
 * Positions and Following would miss every coin past them. Only `members` count: a kept row can outlive its sale.
 */
export function coinsPastLanes(lanes: HomeLanes, own: readonly AppHomeCoin[], members: ReadonlySet<string> | null): readonly AppHomeCoin[] {
  const shown = new Set(APP_HOME_COLUMNS.flatMap((column) => lanes[column]?.map((row) => statKey(row.coin_type)) ?? []));
  return own.filter((row) => {
    const key = statKey(row.coin_type);
    return members?.has(key) && !shown.has(key) && launchedHere(row);
  });
}

/**
 * The lanes with those coins after their own, each where its newest progress puts it and only if it passes that
 * lane's filter. A lane still loading stays so. `tradedWithin` says whether a coin's figures prove a trade that recent.
 */
export function withCoinsPastLanes(lanes: HomeLanes, past: readonly AppHomeCoin[], { filters, stats, nowMs, tradedWithin }: Readonly<{
  filters: AppHomeFilters;
  stats: LiveStats;
  nowMs: number;
  tradedWithin: (coin: AppHomeCoin, seconds: number) => boolean;
}>): HomeLanes {
  const placed = past.flatMap((row) => livePosition(row, stats.get(statKey(row.coin_type)), nowMs) ?? []);
  const join = (column: AppHomeColumn) => {
    const filter = filters[column];
    const rows = placed.filter((one) => {
      if (one.column !== column) return false;
      const facts = { ...appHomeFilterFacts(one.coin), progressBps: one.progressBps };
      const seconds = filter?.trade_seconds;
      return matchesAppHomeLaneFilter(filter, seconds !== undefined && tradedWithin(one.coin, seconds) ? { ...facts, lastTradeMs: nowMs } : facts, nowMs);
    });
    return lanes[column] && rows.length > 0 ? [...lanes[column], ...rows.toSorted(ORDER[column]).map(({ coin }) => coin)] : lanes[column];
  };
  return { new: join("new"), graduating: join("graduating"), graduated: join("graduated") };
}
