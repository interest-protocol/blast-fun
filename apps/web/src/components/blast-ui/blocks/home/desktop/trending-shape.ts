import type { DesktopTrendingRow } from "./DesktopTrending.tsx";

/**
 * What the table's shape depends on: its row count and its optional columns, plus the row body's
 * last measured height in px (absent or 0 when never measured).
 */
export type TrendingWait = Readonly<{ rows: number; liquidity: boolean; holders: boolean; buy: boolean; height?: number }>;

/** The table's shape for these rows: which optional columns it shows. */
export function trendingShape(rows: readonly DesktopTrendingRow[], liquidity: boolean): TrendingWait {
  return {
    rows: rows.length,
    liquidity: liquidity && rows.some((row) => row.liquidity != null),
    holders: rows.some((row) => row.holders !== null),
    buy: rows.some((row) => row.quickBuy !== null),
  };
}
