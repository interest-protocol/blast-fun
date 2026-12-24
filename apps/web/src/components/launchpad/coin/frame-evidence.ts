import type { CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { HOME_TRENDING_WINDOWS, HOME_WINDOW_MS, type HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";

/** A holder count and when it was counted. */
export type HolderRead = Readonly<{ holders: number | null; checkpoint?: number | null; atMs?: number | null }>;

/** The frame's holder count with its own date: null when the frame says nothing of holders, a null count when the reader could not count. */
export function frameHolders(frame: CoinStatsFrame): HolderRead | null {
  const holders = frame.health?.holders ?? frame.holders ?? null;
  if (holders === null && frame.holders_unavailable !== true) return null;
  return { holders, checkpoint: frame.checkpoint, atMs: frame.timestamp_ms };
}

const above0 = (figure: string | number | null | undefined): boolean => Number(figure ?? 0) > 0;

/** The frame proves a trade at or after this time, by any count it carries, or any volume of a DEX pool; 0 when it saw none. */
export function frameTradedSince(frame: CoinStatsFrame): number {
  const since = (traded: boolean, window: HomeTrendingWindow) => traded ? frame.timestamp_ms - HOME_WINDOW_MS[window] : 0;
  const { window_24h: day, volume_24h, volume_5m, windows } = frame;
  // A curve's volume counts the tiny trades its trade time skips.
  const curve = frame.pool_key.startsWith("blast_curve:");
  const valued = (...usd: readonly (string | null | undefined)[]) => !curve && usd.some(above0);
  return Math.max(
    since([day?.trades, day?.buys, day?.sells].some(above0) || valued(day?.volume_usd, volume_24h?.usd), "24h"),
    since(valued(volume_5m?.usd), "5m"),
    ...HOME_TRENDING_WINDOWS.map((window) => {
      const flow = windows?.[window];
      return since([flow?.trades, flow?.buys, flow?.sells, flow?.buyers, flow?.sellers].some(above0) || valued(flow?.volume_usd), window);
    }),
  );
}
