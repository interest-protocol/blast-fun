"use client";

import clsx from "clsx";
import { useState } from "react";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import { DesktopTrending, type DesktopTrendingRow, type TrendingColumn } from "./DesktopTrending.tsx";
import { BOARD_TRENDING } from "./example-trending-data.ts";
import styles from "./example-home.module.css";

/** The table with its header sort working on the sample figures, and each bolt busy for a moment. */
export function TrendingExample({ rows = BOARD_TRENDING, liquidity = true }: Readonly<{ rows?: readonly DesktopTrendingRow[]; liquidity?: boolean }>) {
  const [sort, setSort] = useState<Readonly<{ key: TrendingColumn; asc: boolean }> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const figure = (entry: DesktopTrendingRow): number => {
    const text = sort?.key === "c1" ? entry.c1?.text : sort?.key === "mc" ? entry.coin.marketCap : sort?.key === "hold" ? entry.holders : undefined;
    const value = Number.parseFloat((text ?? "").replace(/[^\d.−-]/g, "").replace("−", "-"));
    const scale = /K$/.test(text ?? "") ? 1e3 : /M$/.test(text ?? "") ? 1e6 : /B$/.test(text ?? "") ? 1e9 : 1;
    return Number.isFinite(value) ? value * scale : Number.NEGATIVE_INFINITY;
  };
  const shown = sort ? rows.toSorted((a, b) => (figure(b) - figure(a)) * (sort.asc ? -1 : 1)) : rows;
  return (
    <div className={clsx("tr", styles.table)}>
      <KitDefs />
      <DesktopTrending label="Trending coins, 1 hour" liquidity={liquidity} other="24h" timeframe="1h"
        rows={shown.map((entry, n) => ({ ...entry, rank: n + 1, busy: busy === entry.coin.key }))} sort={sort}
        onQuickBuy={(coin) => {
          setBusy(coin.key);
          setTimeout(() => setBusy(null), 1200);
        }}
        onSort={(key) => setSort((now) => (now?.key !== key ? { key, asc: false } : now.asc ? null : { key, asc: true }))} />
    </div>
  );
}
