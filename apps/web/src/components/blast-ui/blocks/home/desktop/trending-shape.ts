import type { DesktopTrendingRow } from "./DesktopTrending.tsx";

/** What the table's shape depends on: its row count and its optional columns. */
export type TrendingWait = Readonly<{ rows: number; liquidity: boolean; holders: boolean; buy: boolean }>;

/** The table's shape for these rows: which optional columns it shows. */
export function trendingShape(rows: readonly DesktopTrendingRow[], liquidity: boolean): TrendingWait {
  return {
    rows: rows.length,
    liquidity: liquidity && rows.some((row) => row.liquidity != null),
    holders: rows.some((row) => row.holders !== null),
    buy: rows.some((row) => row.quickBuy !== null),
  };
}
