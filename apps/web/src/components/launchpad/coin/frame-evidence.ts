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

/** The frame proves a trade at or after this time, by any count or volume it carries; 0 when it saw none. */
export function frameTradedSince(frame: CoinStatsFrame): number {
  const since = (traded: boolean, window: HomeTrendingWindow) => traded ? frame.timestamp_ms - HOME_WINDOW_MS[window] : 0;
  const { window_24h: day, volume_24h, volume_5m, windows } = frame;
  // A curve's 5 min volume counts the tiny trades its trade time skips.
  const curve = frame.pool_key.startsWith("blast_curve:");
  return Math.max(
    since([day?.trades, day?.buys, day?.sells, day?.volume_usd, volume_24h?.usd].some(above0), "24h"),
    since(!curve && above0(volume_5m?.usd), "5m"),
    ...HOME_TRENDING_WINDOWS.map((window) => {
      const flow = windows?.[window];
      return since([flow?.trades, flow?.buys, flow?.sells, flow?.buyers, flow?.sellers, flow?.volume_usd].some(above0), window);
    }),
  );
}
