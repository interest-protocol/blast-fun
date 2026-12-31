"use client";

/*
 * The personal lists a Launches column shows in place of a stage. Each hook reads only while its column is on the board.
 */
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";

import { followedOrder } from "../app-home-following.ts";
import { statKey } from "../app-home-live.ts";
import type { Portfolio } from "../portfolio/use-portfolio.tsx";
import { useFollowingRows } from "../use-following-rows.ts";
import { useRowFigures } from "../use-home-rows.ts";
import { useHeldRows, type Holdings } from "../use-personal-rows.ts";
import type { ListClock, ListRead } from "../use-ranked-list.ts";
import { followedFigure } from "./trending-rows.ts";

const WINDOW = "24h";

/** The coins you follow and the ones people you follow bought today, the most traded first. */
export function useFollowingColumn({ nowMs, tradeHistory }: ListClock) {
  const read = useFollowingRows(WINDOW);
  const { figuresOf, pops, observe } = useRowFigures(read.all, { trending: true, window: WINDOW, nowMs, tradeHistory });
  const figure = (row: AppHomeCoin, by: string) => followedFigure(row, figuresOf(row), by, WINDOW, nowMs);
  const list: ListRead = {
    rows: followedOrder(read.all, "trending", figure), figuresOf, pops, observe,
    loading: read.state === "loading", failed: read.state === "failed", fetching: read.fetching, retry: read.refetch,
  };
  return { list, gap: read.gap, missing: read.missing, error: read.error, why: read.state === "quiet" ? "quiet" as const : "none" as const };
}

/** What each held coin is worth decides its place, as in the portfolio. */
function byWorth(rows: readonly AppHomeCoin[], coins: Portfolio["coins"]): readonly AppHomeCoin[] {
  const place = new Map(coins?.map((coin, index) => [statKey(coin.coin_type), index]));
  const at = (row: AppHomeCoin) => place.get(statKey(row.coin_type)) ?? place.size;
  return rows.toSorted((a, b) => at(a) - at(b));
}

/** The coins you hold, the most valuable first. `empty`: the wallet was read and holds none. `unlisted`: how many of them the market cannot show. */
export function usePositionsColumn({ portfolio, nowMs, tradeHistory }: ListClock & Readonly<{ portfolio: Holdings & Pick<Portfolio, "coins"> }>) {
  const { all, empty, unlisted, loading, failed, fetching, retry } = useHeldRows(portfolio, WINDOW);
  const { figuresOf, pops, observe } = useRowFigures(all, { trending: true, window: WINDOW, nowMs, tradeHistory });
  const list: ListRead = { rows: byWorth(all, portfolio.coins), figuresOf, pops, observe, loading, failed, fetching, retry };
  return { list, empty, unlisted };
}
