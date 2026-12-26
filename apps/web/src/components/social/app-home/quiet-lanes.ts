import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";

import { homeCoinKey } from "../coin-home/home-model.ts";
import { currentProgress, statKey, type LiveStat, type LiveStats } from "./app-home-live.ts";
import { lastTradeOf } from "./personal-lanes.ts";
import type { HomeLanes } from "./use-home-board.ts";

/** Bonding shows at least this many coins, while New has them to give and keeps as many itself. */
const LANE_FLOOR = 5;

/** Launched or traded in the last day. */
function movesToday(coin: AppHomeCoin, stat: LiveStat | undefined, nowMs: number): boolean {
  const last = Math.max(coin.launched_ms ?? 0, coin.last_trade_ms ?? 0, lastTradeOf(coin, stat) ?? 0);
  return last > nowMs - HOME_WINDOW_MS["24h"];
}

/**
 * New and Bonding on a quiet day. Few coins past the bonding line: the fullest of New take the places left in its first
 * five, while New keeps five. New then starts with its open presales and the coins that move today, each part
 * in the lane's own order, so on a busy day nothing changes. A lane the trader filtered (`open` is false) stays whole, and
 * a `paid` coin never leaves the column its place is in.
 */
export function quietLanes(lanes: HomeLanes, stats: LiveStats, nowMs: number, open: (column: AppHomeColumn) => boolean, paid: ReadonlySet<string>): HomeLanes {
  if (!lanes.new || !open("new")) return lanes;
  const statOf = (coin: AppHomeCoin) => stats.get(statKey(coin.coin_type));
  const { new: coins, graduating } = lanes;
  const curves = coins.filter((coin) => !coin.sale);
  const room = graduating && open("graduating") ? Math.max(0, LANE_FLOOR - graduating.length) : 0;
  const fill = (coin: AppHomeCoin) => currentProgress(coin, statOf(coin)) ?? 0;
  const fullest = curves.toSorted((a, b) => fill(b) - fill(a));
  const closestOf = (from: readonly AppHomeCoin[]) => from.slice(0, Math.min(room, Math.max(0, curves.length - LANE_FLOOR)));
  const first = (coin: AppHomeCoin) => coin.sale !== null || movesToday(coin, statOf(coin), nowMs);
  const without = (closest: readonly AppHomeCoin[]) => {
    const moved = new Set(closest);
    const rest = coins.filter((coin) => !moved.has(coin));
    return [...rest.filter(first), ...rest.filter((coin) => !first(coin))];
  };
  const isPaid = (coin: AppHomeCoin) => paid.has(homeCoinKey(coin));
  const closest = closestOf(fullest.filter((coin) => !isPaid(coin)));
  const rows = without(closest);
  const stays = new Set(rows);
  // First place is earned: a coin that stays in New only because it is paid does not lead it.
  const leader = rows[0] && isPaid(rows[0]) ? without(closestOf(fullest)).find((coin) => stays.has(coin)) : rows[0];
  return {
    ...lanes,
    new: leader ? [leader, ...rows.filter((coin) => coin !== leader)] : rows,
    graduating: closest.length ? [...graduating!, ...closest] : graduating,
  };
}
