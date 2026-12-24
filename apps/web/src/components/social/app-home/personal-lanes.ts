import { appHomeFilterFacts, matchesAppHomeLaneFilter, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { APP_HOME_COLUMNS, compareBondingProgress, compareNewProgress, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import { blastV1Coin } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { inFollowing } from "./app-home-following.ts";
import { livePosition, statKey, type LiveStat, type LiveStats } from "./app-home-live.ts";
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
  return own.filter((row) => members && inFollowing(members, row) && !shown.has(statKey(row.coin_type)) && launchedHere(row));
}

/**
 * The newest time this coin is known to have traded, or null. Its activity also holds claims and commits, so with one of
 * those only the previewed traders' own times count. Volume over five minutes proves a trade no older than its start.
 */
export function lastTradeOf({ activity, volume_5m: recent }: AppHomeCoin, stat: LiveStat | undefined): number | null {
  const onTape = activity.claimers + activity.backers === 0 ? [activity.latest_ms ?? 0]
    : activity.preview.flatMap(({ buys, sells }) => [buys?.latest_ms ?? 0, sells?.latest_ms ?? 0]);
  const inPool = recent && Number(recent.usd ?? 0) > 0 ? recent.as_of_ms - HOME_WINDOW_MS["5m"] : 0;
  return Math.max(...onTape, inPool, stat?.tradedSinceMs ?? 0) || null;
}

/**
 * The lanes with those coins after their own, each where its newest progress puts it and only if it passes that
 * lane's filter. A lane still loading stays so.
 */
export function withCoinsPastLanes(lanes: HomeLanes, past: readonly AppHomeCoin[], { filters, stats, nowMs }: Readonly<{
  filters: AppHomeFilters;
  stats: LiveStats;
  nowMs: number;
}>): HomeLanes {
  const placed = past.flatMap((row) => livePosition(row, stats.get(statKey(row.coin_type)), nowMs) ?? []);
  const join = (column: AppHomeColumn) => {
    const rows = placed.filter(({ coin, column: own, progressBps }) => own === column && matchesAppHomeLaneFilter(filters[column],
      { ...appHomeFilterFacts(coin), progressBps, lastTradeMs: lastTradeOf(coin, stats.get(statKey(coin.coin_type))) }, nowMs));
    return lanes[column] && rows.length > 0 ? [...lanes[column], ...rows.toSorted(ORDER[column]).map(({ coin }) => coin)] : lanes[column];
  };
  return { new: join("new"), graduating: join("graduating"), graduated: join("graduated") };
}
