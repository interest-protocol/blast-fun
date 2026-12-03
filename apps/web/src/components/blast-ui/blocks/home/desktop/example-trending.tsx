"use client";

/*
 * The frozen board's Trending table (1 hour, first frame) for the DesktopTrending examples only:
 * names, figures, fills and buy shares are the board's; the chart lines are a plain rise or fall.
 */
import clsx from "clsx";
import { useState } from "react";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import type { DesktopCoin } from "./coin.ts";
import { DesktopTrending, type DesktopTrendingRow, type TrendingChange, type TrendingColumn } from "./DesktopTrending.tsx";
import { QUICK_BUY_2_SUI } from "./example-coins.ts";
import styles from "./example-home.module.css";

const UP = [100, 101, 100.6, 102.4, 102, 104.1, 105.3, 104.8, 106.4];
const DOWN = [106, 105.2, 105.8, 104, 104.3, 102.6, 101.8, 102.1, 100.4];
const DIRS = { "+": "up", "−": "down" } as const;

function change(text: string, window: string): TrendingChange {
  if (text === "–") return { text, dir: "flat", say: `No ${window} change yet` };
  const plural = window === "1 hour" ? "1 hour" : `${window}s`;
  return { text, dir: DIRS[text[0] as "+" | "−"] ?? "flat", say: `${text} in ${plural}` };
}

type Sample = readonly [name: string, symbol: string, age: string | null, ring: number | "graduated" | null, verified: boolean,
  price: string, c1: string, c2: string, chart: string, up: boolean, vol: string, mc: string, liq: string, hold: string,
  trades: string, buys: string, sells: string, buyPct: number];

const BOARD: readonly Sample[] = [
  ["Snowball", "SNOW", "9h", 99, false, "$0.0000521", "+6.4%", "–", "No 7 day change yet, chart since launch", true, "$2.7K", "$52.1K", "$18.8K", "1,184", "108", "71", "37", 66],
  ["Sui", "SUI", null, null, false, "$3.20", "+1.1%", "+4.2%", "+9.8% over 7 days", true, "$28.5M", "$11.8B", "$86.4M", "18.4M", "18.3K", "9,650", "8,643", 53],
  ["Glint", "GLINT", "20h", 87, true, "$0.0000458", "+7.8%", "–", "No 7 day change yet, chart since launch", true, "$2.4K", "$45.8K", "$16.5K", "968", "86", "60", "26", 70],
  ["Stone Cut", "STONE", "1d", 92, true, "$0.0000482", "+4.1%", "+12.4%", "No 7 day change yet, chart since launch", true, "$2.1K", "$48.2K", "$17.4K", "1,042", "74", "45", "29", 61],
  ["DeepBook", "DEEP", null, null, false, "$0.142", "+2.8%", "+7.6%", "+14.9% over 7 days", true, "$2.5M", "$512M", "$9.2M", "148K", "1,976", "1,126", "850", 57],
  ["August", "AUG", "3d", "graduated", false, "$0.000148", "+1.6%", "+3.8%", "No 7 day change yet, chart since launch", true, "$2.7K", "$148K", "$41.6K", "2,316", "88", "48", "40", 55],
  ["Radial", "RAD", "4h", 32, false, "$0.0000126", "+5.2%", "–", "No 7 day change yet, chart since launch", true, "$869", "$12.6K", "$4.5K", "412", "42", "26", "16", 62],
  ["Walrus", "WAL", null, null, false, "$0.418", "+1.9%", "+5.2%", "−3.1% over 7 days", false, "$1.5M", "$612M", "$7.4M", "91K", "1,290", "706", "584", 55],
  ["Vela", "VELA", "6d", "graduated", true, "$0.0000940", "+2.4%", "+6.3%", "No 7 day change yet, chart since launch", true, "$1.4K", "$94K", "$28.9K", "1,409", "49", "27", "22", 55],
  ["Cetus", "CETUS", null, null, false, "$0.108", "−0.7%", "+3.1%", "+6.4% over 7 days", true, "$419K", "$98.4M", "$4.1M", "214K", "633", "305", "328", 48],
  ["Bluefin", "BLUE", null, null, false, "$0.0830", "+2.2%", "+1.6%", "+4.1% over 7 days", true, "$117K", "$24.9M", "$1.1M", "38K", "224", "124", "100", 55],
  ["Sun", "SUN", "4d", "graduated", false, "$0.000121", "−0.8%", "−1.9%", "No 7 day change yet, chart since launch", true, "$955", "$121K", "$35.2K", "1,877", "32", "15", "17", 47],
];

/**
 * The board hand-picks each tile's tint; these keys hash (`tileTone`) to the same tints, so the
 * example's tiles match it. A real coin's key is its coin type.
 */
const BOARD_TINT_KEYS = ["SNOW-3", "SUI-2", "GLINT-4", "STONE-4", "DEEP-2", "AUG-3", "RAD-4", "WAL", "VELA-3", "CETUS", "BLUE", "SUN-2"];

function row(sample: Sample, rank: number): DesktopTrendingRow {
  const [name, symbol, age, ring, verified, price, c1, c2, chart, up, vol, mc, liq, hold, trades, buys, sells, buyPct] = sample;
  const blast = age !== null;
  const coin: DesktopCoin = {
    key: BOARD_TINT_KEYS[rank - 1] ?? symbol, href: `#${symbol.toLowerCase()}`, symbol, name, address: `0x2::${symbol.toLowerCase()}::${symbol}`, logo: null,
    kind: ring === "graduated" || !blast ? "graduated" : "bonding", progress: typeof ring === "number" ? ring : null,
    priceUsd: null, marketCap: mc, change: null, age, links: {}, hot: false, verified, spark: up ? UP : DOWN,
  };
  return {
    coin, rank, blast, sub: blast ? `${symbol} · ${age}` : symbol, price: { text: price, say: price },
    c1: change(c1, "1 hour"), c2: change(c2, "24 hour"), chartSay: chart, volume: vol, liquidity: liq, holders: hold,
    trades: { text: trades, buyPct, say: `${trades}: ${buys} buys, ${sells} sells` },
    quickBuy: symbol === "SUI" ? null : QUICK_BUY_2_SUI,
  };
}

export const BOARD_TRENDING: readonly DesktopTrendingRow[] = BOARD.map((sample, n) => row(sample, n + 1));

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
      <DesktopTrending chartLabel="7d" label="Trending coins, 1 hour" liquidity={liquidity} other="24h" timeframe="1h"
        rows={shown.map((entry, n) => ({ ...entry, rank: n + 1, busy: busy === entry.coin.key }))} sort={sort}
        onQuickBuy={(coin) => {
          setBusy(coin.key);
          setTimeout(() => setBusy(null), 1200);
        }}
        onSort={(key) => setSort((now) => (now?.key !== key ? { key, asc: false } : now.asc ? null : { key, asc: true }))} />
    </div>
  );
}
