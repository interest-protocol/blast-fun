import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { COIN_SWAP_TAPE_LIMIT } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { cursorCheckpoint } from "#web/components/launchpad/market-stream-hub.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import { PRESSURE_SERVES_MS, tapePressure } from "./coin-market-facts.ts";

type Swap = Parameters<typeof tapePressure>[0][number] & { cursor?: string; checkpoint?: number };
const fresh = (at: number, now: number | null) => now === null || now - at <= PRESSURE_SERVES_MS;

/** Before the coin tape joins, use only a common range that all requested pools answered. */
export function poolPressureSwaps(rows: readonly Pick<ActivityRow, "kind" | "timestampMs" | "actor" | "volumeUsd" | "checkpoint">[]): readonly Swap[] {
  const swaps: Swap[] = [];
  for (const row of rows) {
    if (!row.actor || (row.kind !== "venue_buy" && row.kind !== "venue_sell")) return [];
    swaps.push({ checkpoint: row.checkpoint, side: row.kind === "venue_buy" ? "buy" : "sell", sender: row.actor, timestamp_ms: row.timestampMs, usd_value: row.volumeUsd ?? null });
  }
  return swaps;
}

const recentWindow = (count: number) => count === 1 ? "last trade" : `last ${count} trades`;

export type LastTrade = Readonly<{ at: number | null; live: boolean }>;
export type TradeCounts = Readonly<{ buys: number; sells: number; window: string; lastTrade?: LastTrade }>;

/** A listed coin without a dollar window. DEX counts include unpriced swaps, so never turn them into dollar shares. */
export function listedPressure(day: HomeCoin["dex_swaps"], swaps: readonly Swap[], live: boolean, now: number | null, tracked?: Pick<TradeCounts, "buys" | "sells"> | null): Pressure | TradeCounts | null {
  const [newest] = swaps;
  if (day?.sides && day.count && fresh(day.to_ms, now)) {
    const checkpoint = newest?.checkpoint ?? cursorCheckpoint(newest?.cursor);
    if (!newest || (newest.timestamp_ms <= day.to_ms && (checkpoint === null || checkpoint <= day.market_checkpoint))) {
      return { ...day.sides, window: "24h" };
    }
  }
  if (!newest) {
    return tracked && tracked.buys + tracked.sells > 0 ? { buys: tracked.buys, sells: tracked.sells, window: "24h · tracked pools" } : null;
  }

  // The same uninterrupted sample supplies the amounts, label and timestamp, even while reconnecting.
  const recent = swaps.slice(0, COIN_SWAP_TAPE_LIMIT);
  const at = newest.timestamp_ms;
  const lastTrade = { at: Number.isSafeInteger(at) && at > 0 && Number.isFinite(new Date(at).getTime()) ? at : null, live };
  const window = recentWindow(recent.length);
  const priced = tapePressure(recent, window);
  if (priced) return { ...priced, lastTrade };
  const buys = recent.filter((swap) => swap.side === "buy").length;
  return { buys, sells: recent.length - buys, window, lastTrade };
}
