"use client";

import clsx from "clsx";
import { useState } from "react";

import { ExampleFollows } from "../RowFollow.example.client.tsx";
import { KitDefs } from "../../../kit/icons-coin.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { HomeEmpty } from "../BlastGirlDance.tsx";
import { useTrendingBarExample, type TrendingBarStart } from "../TrendingBar.example.client.tsx";
import { TrendingBar } from "../TrendingBar.tsx";
import { DesktopTrending, type DesktopTrendingRow, type TrendingColumn } from "./DesktopTrending.tsx";
import { trendingShape } from "./trending-shape.ts";
import { BOARD_TRENDING } from "./example-trending-data.ts";
import styles from "./example-home.module.css";

/** The headers that pick a sort on Home (the window's change, Volume, Market cap); the rest are labels. */
const SORTABLE = new Set<TrendingColumn>(["c1", "vol", "mc"]);

function exampleWindow(rows: readonly DesktopTrendingRow[], timeframe: string) {
  // The fixture only has 1h activity and 1h/24h changes. Leave other reads blank.
  return timeframe === "1h" ? rows : rows.map((row) => ({
    ...row, c1: timeframe === "24h" ? row.c2 : null, c2: timeframe === "24h" ? row.c1 : row.c2,
    volume: null, trades: null,
  }));
}

/**
 * The table with its header sort working on the sample figures (highest first; pressing the sorted
 * header again goes back to the read's order, as Home's Trending sort does), and each bolt busy for a moment.
 */
export function TrendingExample({ rows = BOARD_TRENDING, liquidity = true, waiting = false, bar, empty }: Readonly<{
  rows?: readonly DesktopTrendingRow[];
  liquidity?: boolean;
  waiting?: boolean;
  /** Home's controls row over the table, as it starts. */
  bar?: TrendingBarStart;
  /** The empty list's line, in place of the table. */
  empty?: string;
}>) {
  const controls = useTrendingBarExample(bar);
  const { timeframe } = controls;
  const other = timeframe === "24h" ? "1h" : "24h";
  const windowRows = exampleWindow(rows, timeframe);
  const [sort, setSort] = useState<TrendingColumn | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const figure = (entry: DesktopTrendingRow): number => {
    const text = sort === "c1" ? entry.c1?.text : sort === "mc" ? entry.coin.marketCap : sort === "vol" ? entry.volume : undefined;
    const value = Number.parseFloat((text ?? "").replace(/[^\d.−-]/g, "").replace("−", "-"));
    // "$1.2M" and a compact move ("+9.9M%") both scale by their suffix.
    const suffix = /([KMB])%?$/.exec(text ?? "")?.[1];
    const scale = suffix === "K" ? 1e3 : suffix === "M" ? 1e6 : suffix === "B" ? 1e9 : 1;
    return Number.isFinite(value) ? value * scale : Number.NEGATIVE_INFINITY;
  };
  const shown = sort ? windowRows.toSorted((a, b) => figure(b) - figure(a)) : windowRows;
  return (
    <ExampleFollows><div className={clsx("tr", styles.table)}>
      <KitDefs />
      {bar ? <TrendingBar frame="desktop" {...controls} /> : null}
      {empty ? <HomeEmpty action={<KitButton size="sm" variant="primary">All coins</KitButton>} title={empty} /> : <DesktopTrending label={`Trending coins, ${timeframe}`}
        liquidity={liquidity} other={other} timeframe={timeframe}
        rows={waiting ? [] : shown.map((entry, n) => ({ ...entry, rank: n + 1, busy: busy === entry.coin.key }))}
        wait={waiting ? trendingShape(rows, liquidity) : undefined} sort={sort ? { key: sort, asc: false } : null} sortable={SORTABLE}
        onQuickBuy={(coin) => {
          setBusy(coin.key);
          setTimeout(() => setBusy(null), 1200);
        }}
        onSort={(key) => setSort((now) => (now === key ? null : key))} />}
    </div></ExampleFollows>
  );
}
