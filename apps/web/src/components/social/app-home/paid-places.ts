import { APP_HOME_COLUMNS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { promotedOrder } from "@blast/core/modules/social/contracts/promotions.ts";

import { homeCoinKey } from "../coin-home/home-model.ts";
import { livePosition, statKey, type Board, type LiveStats } from "./app-home-live.ts";
import type { HomeLanes } from "./use-home-board.ts";

/** A coin with a paid place, and the column its newest progress puts it in. Null: no column takes it now. */
export type PaidCoin = Readonly<{ coin: AppHomeCoin; column: AppHomeColumn | null }>;

type Lanes = Readonly<Record<AppHomeColumn, readonly AppHomeCoin[] | null>>;

/** The read's paid coins, earliest payer first. */
export function paidCoins(promoted: readonly AppHomeCoin[] | undefined, stats: LiveStats, nowMs: number): readonly PaidCoin[] {
  return (promoted ?? []).map((row) => livePosition(row, stats.get(statKey(row.coin_type)), nowMs) ?? { coin: row, column: null });
}

/** Each paid coin's row in the column that shows it, or the row it would `join` its own column with. */
function paidRows(lanes: Lanes, paid: readonly PaidCoin[]) {
  const shown = new Map(APP_HOME_COLUMNS.flatMap((column) =>
    (lanes[column] ?? []).map((coin) => [statKey(coin.coin_type), { coin, column, joins: false }] as const)));
  return paid.map((each) => shown.get(statKey(each.coin.coin_type)) ?? { ...each, joins: true });
}

/** The board with every paid coin its columns leave out, so those stream their figures and trades as any other. */
export function withPaidCoins(board: Board, paid: readonly PaidCoin[]): Board {
  const rows = paidRows(board, paid);
  const join = (column: AppHomeColumn) => {
    const joining = rows.filter((row) => row.column === column && row.joins);
    return joining.length > 0 ? [...board[column], ...joining.map(({ coin }) => coin)] : board[column];
  };
  return paid.length > 0 ? { new: join("new"), graduating: join("graduating"), graduated: join("graduated") } : board;
}

/**
 * The lanes with their paid places taken, and the keys of the coins that hold one. Trending's rule, `promotedOrder`,
 * seats them, and only in a column the trader has not filtered (`open`). A column's first coin always earned it.
 */
export function seatPaidCoins(lanes: HomeLanes, paid: readonly PaidCoin[], open: (column: AppHomeColumn) => boolean): Readonly<{ lanes: HomeLanes; seated: readonly string[] }> {
  const rows = paidRows(lanes, paid);
  const seated: string[] = [];
  const seat = (column: AppHomeColumn) => {
    const own = lanes[column];
    const here = rows.filter((row) => row.column === column);
    if (!own?.length || here.length === 0 || !open(column)) return own;
    const keys = here.map(({ coin }) => homeCoinKey(coin));
    seated.push(...keys.filter((key) => key !== homeCoinKey(own[0]!)));
    return promotedOrder([...own, ...here.filter(({ joins }) => joins).map(({ coin }) => coin)], keys, homeCoinKey);
  };
  return { lanes: { new: seat("new"), graduating: seat("graduating"), graduated: seat("graduated") }, seated };
}
