"use client";

import clsx from "clsx";
import { useState } from "react";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import controls from "../../../kit/Toolbar.module.css";
import { HomeEmpty } from "../BlastGirlDance.tsx";
import { FollowingChip } from "../FollowingChip.tsx";
import { DesktopTrending, type DesktopTrendingRow, type TrendingColumn } from "./DesktopTrending.tsx";
import { trendingShape } from "./trending-shape.ts";
import { BOARD_TRENDING } from "./example-trending-data.ts";
import styles from "./example-home.module.css";

/** The headers that pick a sort on Home (the window's change, Volume, Market cap); the rest are labels. */
const SORTABLE = new Set<TrendingColumn>(["c1", "vol", "mc"]);

function exampleWindow(rows: readonly DesktopTrendingRow[], frame: string, on: boolean) {
  const timeframe = on ? (frame === "6h" || frame === "24h" ? "24h" : "1h") : frame;
  const other = timeframe === "24h" ? "1h" : "24h";
  // The fixture only has 1h activity and 1h/24h changes. Leave other reads blank.
  const windowRows = timeframe === "1h" ? rows : rows.map((row) => ({
    ...row, c1: timeframe === "24h" ? row.c2 : null, c2: timeframe === "24h" ? row.c1 : row.c2,
    volume: null, trades: null,
  }));
  return { timeframe, other, windowRows };
}

/**
 * The table with its header sort working on the sample figures (highest first; pressing the sorted
 * header again goes back to the read's order, as Home's Trending sort does), and each bolt busy for a moment.
 */
export function TrendingExample({ rows = BOARD_TRENDING, liquidity = true, waiting = false, following, empty }: Readonly<{
  rows?: readonly DesktopTrendingRow[];
  liquidity?: boolean;
  waiting?: boolean;
  /** Home's controls row over the table: the timeframe and the Following chip. */
  following?: Readonly<{ on: boolean; signedOut?: boolean }>;
  /** The empty Following list's line, in place of the table. */
  empty?: string;
}>) {
  const [frame, setFrame] = useState("1h");
  const [on, setOn] = useState(following?.on ?? false);
  const { timeframe, other, windowRows } = exampleWindow(rows, frame, on);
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
    <div className={clsx("tr", styles.table)}>
      <KitDefs />
      {following ? (
        <div className="tr-ctl">
          <Seg aria-label="Timeframe" className={controls.homeSwitch} fit
            items={["1m", "5m", "1h", "6h", "24h"].map((value) => ({
              value, label: value, disabled: on && value !== "1h" && value !== "24h",
            }))}
            onValueChange={setFrame} value={timeframe} />
          <FollowingChip on={on} onPress={() => { if (!following.signedOut) setOn((now) => !now); }} signedOut={following.signedOut} />
        </div>
      ) : null}
      {empty ? <HomeEmpty action={<KitButton size="sm" variant="primary">All coins</KitButton>} title={empty} /> : <DesktopTrending label={`Trending coins, ${timeframe}`}
        liquidity={liquidity} other={other} timeframe={timeframe}
        rows={waiting ? [] : shown.map((entry, n) => ({ ...entry, rank: n + 1, busy: busy === entry.coin.key }))}
        wait={waiting ? trendingShape(rows, liquidity) : undefined} sort={sort ? { key: sort, asc: false } : null} sortable={SORTABLE}
        onQuickBuy={(coin) => {
          setBusy(coin.key);
          setTimeout(() => setBusy(null), 1200);
        }}
        onSort={(key) => setSort((now) => (now === key ? null : key))} />}
    </div>
  );
}
