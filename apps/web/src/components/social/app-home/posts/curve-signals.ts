import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import { statKey } from "../app-home-live.ts";

export type BoardCoin = Readonly<{ row: AppHomeCoin; column: AppHomeColumn }>;

/** A launch can say "migrated" as soon as the coin exists. Only the curve says when it stops trading. */
export function liveCurve(row: AppHomeCoin) {
  return row.venue === "blast_curve" && row.curve?.lifecycle === "live";
}

/** One snapshot per active curve, using only the public Launches board. A score of zero skips a category. */
export function curveSignals(board: Iterable<BoardCoin>, nowMs: number) {
  const available = new Map<string, BoardCoin>();
  const day = nowMs - HOME_WINDOW_MS["24h"];
  for (const coin of board) {
    const { row } = coin;
    if (!liveCurve(row) || row.activity.window !== "24h") continue;
    if ((row.last_trade_ms ?? 0) <= day && (row.launched_ms ?? 0) <= day) continue;
    available.set(statKey(row.coin_type), coin);
  }
  const picks: BoardCoin[] = [];
  function pick(score: (row: AppHomeCoin) => number) {
    let best = 0;
    let key: string | undefined;
    for (const [id, { row }] of available) {
      const value = score(row);
      if (value > best) {
        best = value;
        key = id;
      }
    }
    if (key !== undefined) {
      picks.push(available.get(key)!);
      available.delete(key);
    }
  }
  pick((row) => row.hot ? row.last_trade_ms ?? 0 : 0);
  pick((row) => (row.progress_bps ?? 0) >= 9000 ? row.progress_bps! : 0);
  pick(({ activity }) => activity.buyers - activity.sellers);
  pick((row) => (row.launched_ms ?? 0) - day);
  pick(({ activity }) => activity.sellers - activity.buyers);
  pick((row) => Number(row.volume_usd));
  return picks;
}

/** Describe the current figures even if the market has moved since the reader opened Signals. */
export function signalReason(row: Pick<AppHomeCoin, "hot" | "launched_ms"> & {
  activity: Pick<AppHomeCoin["activity"], "buyers" | "sellers">;
}, progress: number | null, nowMs: number): string {
  if (progress === 100) return "Curve filled";
  if (row.hot) return "Trading picked up in 5m";
  if (progress !== null && progress >= 90) return "Near graduation";
  const { buyers, sellers } = row.activity;
  if (buyers > sellers) return "More buyers than sellers";
  if (sellers > buyers) return "More sellers than buyers";
  if (row.launched_ms !== null && row.launched_ms > nowMs - HOME_WINDOW_MS["24h"]) return "New launch";
  return "Trading activity";
}
