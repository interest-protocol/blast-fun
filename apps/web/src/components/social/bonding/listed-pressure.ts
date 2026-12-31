import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { COIN_SWAP_TAPE_LIMIT } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import { tapePressure } from "./coin-market-facts.ts";

type Swap = Parameters<typeof tapePressure>[0][number] & { cursor?: string; checkpoint?: number };
export type TradeCounts = Readonly<{ buys: number; sells: number }>;
/** The day's counts, and the time and checkpoint they were counted to. */
export type DayCounts = Readonly<{ trades: TradeCounts; atMs: number; checkpoint: number }>;
/** The newest trades with none missing between them. `live`: the stream still adds to them. */
export type RecentTape = Readonly<{ swaps: readonly Swap[]; live: boolean }>;

/** Before the coin tape joins, use only a common range that all requested pools answered. */
export function poolPressureSwaps(rows: readonly Pick<ActivityRow, "kind" | "timestampMs" | "actor" | "volumeUsd" | "checkpoint">[]): readonly Swap[] {
  const swaps: Swap[] = [];
  for (const row of rows) {
    if (row.kind !== "venue_buy" && row.kind !== "venue_sell") return [];
    swaps.push({ checkpoint: row.checkpoint, side: row.kind === "venue_buy" ? "buy" : "sell", sender: row.actor, timestamp_ms: row.timestampMs, usd_value: row.volumeUsd ?? null });
  }
  return swaps;
}

/** The DEXes' own count of a listed coin's day. One without a trade is a coin they do not count. */
export function listedDayCounts(day: HomeCoin["dex_swaps"]): DayCounts | null {
  return day?.sides && day.count ? { trades: day.sides, atMs: day.to_ms, checkpoint: day.market_checkpoint } : null;
}

export type RecentTrades = Readonly<{ trades: TradeCounts; pressure: Pressure | null; count: number; at: number | null; live: boolean }>;

/** What a listed coin's last trades come to, for a coin whose day nobody counted. One uninterrupted sample gives every figure, even while reconnecting. */
export function recentTrades({ swaps, live }: RecentTape): RecentTrades | null {
  const recent = swaps.slice(0, COIN_SWAP_TAPE_LIMIT);
  if (!recent.length) return null;
  const at = recent[0]!.timestamp_ms;
  const buys = recent.filter((swap) => swap.side === "buy").length;
  return {
    trades: { buys, sells: recent.length - buys }, pressure: tapePressure(recent, "recent"), count: recent.length,
    at: Number.isSafeInteger(at) && at > 0 && Number.isFinite(new Date(at).getTime()) ? at : null, live,
  };
}
