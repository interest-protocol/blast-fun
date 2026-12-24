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

/**
 * The rows to stream: the board with its paid coins at the head of their columns, also those a column leaves out.
 * A stream that takes only a column's first coins still takes these, which stand near the top on screen.
 */
export function withPaidCoins(board: Board, paid: readonly PaidCoin[]): Board {
  if (paid.length === 0) return board;
  const rows = paidRows(board, paid);
  const lead = (column: AppHomeColumn) => {
    const here = rows.filter((row) => row.column === column).map(({ coin }) => coin);
    return here.length > 0 ? [...new Set([...here, ...board[column]])] : board[column];
  };
  return { new: lead("new"), graduating: lead("graduating"), graduated: lead("graduated") };
}

/**
 * The lanes with their paid places taken, and the keys of their paid coins. Trending's rule, `promotedOrder`, seats
 * them, and only in a column the trader has not filtered (`open`).
 */
export function seatPaidCoins(lanes: HomeLanes, paid: readonly PaidCoin[], open: (column: AppHomeColumn) => boolean): Readonly<{ lanes: HomeLanes; seated: readonly string[] }> {
  if (paid.length === 0) return { lanes, seated: [] };
  const rows = paidRows(lanes, paid);
  const seated: string[] = [];
  const seat = (column: AppHomeColumn) => {
    const own = lanes[column];
    const here = rows.filter((row) => row.column === column);
    if (!own?.length || here.length === 0 || !open(column)) return own;
    const keys = here.map(({ coin }) => homeCoinKey(coin));
    seated.push(...keys);
    return promotedOrder([...own, ...here.filter(({ joins }) => joins).map(({ coin }) => coin)], keys, homeCoinKey);
  };
  return { lanes: { new: seat("new"), graduating: seat("graduating"), graduated: seat("graduated") }, seated };
}

/** The seated coins to mark, by the rows on screen (a row under the mouse holds its place): never a column's first coin, which earned it. */
export function markedCoins(seated: readonly string[], shown: HomeLanes): readonly string[] {
  if (seated.length === 0) return seated;
  const firsts = APP_HOME_COLUMNS.flatMap((column) => (shown[column] ?? []).slice(0, 1).map(homeCoinKey));
  return seated.filter((key) => !firsts.includes(key));
}
