"use client";

import clsx from "clsx";
import type { ReactNode } from "react";
import { ChipGroup } from "../../kit/Chip.tsx";
import { kitSlots } from "../../kit/board-slots.ts";
import { Seg } from "../../kit/Seg.tsx";
import controls from "../../kit/Toolbar.module.css";
import { FiltersOn, type FilterOn } from "./FiltersOn.tsx";
import { TRENDING_LISTS, type TrendingListKey } from "./trending-orders.ts";
import styles from "./TrendingBar.module.css";

const TIMEFRAMES = [
  { value: "1m", label: "1m", say: "1 minute" },
  { value: "5m", label: "5m", say: "5 minutes" },
  { value: "1h", label: "1h", say: "1 hour" },
  { value: "6h", label: "6h", say: "6 hours" },
  { value: "24h", label: "24h", say: "24 hours" },
] as const;
export type TrendingTimeframe = (typeof TIMEFRAMES)[number]["value"];

export type TrendingBarProps = Readonly<{
  /** The phone puts the timeframe over a row that slides sideways; the desktop has room for one row. */
  frame: "phone" | "desktop";
  /** Which list: Trending, Movers or Most holders. */
  list: TrendingListKey;
  onList: (list: TrendingListKey) => void;
  timeframe: TrendingTimeframe;
  onTimeframe: (timeframe: TrendingTimeframe) => void;
  /** The timeframes your own coins have no figures for: they keep their place, off. */
  unavailable?: readonly TrendingTimeframe[];
  /** Positions and Following (`LaunchFilterControls`). */
  filters?: ReactNode;
  /** Which columns the desktop table shows (`TableColumns`). */
  columns?: ReactNode;
  /** The Filters that are on, on their own line. */
  filtersOn?: readonly FilterOn[];
}>;

/** Trending's controls over its list: the lists inside it, the timeframe, and the filters for your own coins. */
export function TrendingBar({ frame, list, onList, timeframe, onTimeframe, unavailable = [], filters, columns, filtersOn = [] }: TrendingBarProps) {
  const lists = <ChipGroup aria-label="List" className={styles.lists} onValueChange={onList} options={TRENDING_LISTS} value={list} />;
  const times = <Seg aria-label="Timeframe" className={clsx(kitSlots.trendingTimeframe, controls.control)} fit={frame === "desktop"}
    items={TIMEFRAMES.map(({ value, label, say }) => {
      const off = unavailable.includes(value);
      return { value, label: <span>{label}</span>, "aria-label": off ? `${say}, not with your own coins` : say, disabled: off };
    })} onValueChange={onTimeframe} value={timeframe} />;
  if (frame === "desktop") return <>
    <div className="tr-ctl">{lists}<div className={styles.end}>{times}{filters}{columns}</div></div>
    <FiltersOn className={styles.on} filters={filtersOn} />
  </>;
  return <div className={styles.phone}>
    <div className="tr-bar">{times}</div>
    <div className={styles.strip} data-layout-cut="">{lists}{filters}</div>
    <FiltersOn filters={filtersOn} />
  </div>;
}
