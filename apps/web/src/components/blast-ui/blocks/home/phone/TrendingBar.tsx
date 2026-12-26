"use client";

import clsx from "clsx";
import type { ReactNode } from "react";
import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { Seg, type SegItem } from "../../../kit/Seg.tsx";
import controls from "../../../kit/Toolbar.module.css";
import { FollowingChip, type FollowingChipProps } from "../FollowingChip.tsx";
import styles from "./TrendingBar.module.css";

export type TrendingTimeframe = "1m" | "5m" | "1h" | "6h" | "24h";
export type TrendingScope = "all" | "blast" | "sui";

export type TrendingBarProps = Readonly<{
  timeframe: TrendingTimeframe;
  onTimeframe: (timeframe: TrendingTimeframe) => void;
  /** The timeframes offered, in this order; every one by default. */
  timeframes?: readonly TrendingTimeframe[];
  /** Windows omitted while a personal filter is active. */
  unavailable?: readonly TrendingTimeframe[];
  /** Which coins rank: every coin, Blast launches only, or other Sui coins. Without `onScope` the control is left out. */
  scope?: TrendingScope;
  onScope?: (scope: TrendingScope) => void;
  /** Home's Following filter, beside the timeframe; left out, the bar shows the timeframe alone. */
  following?: FollowingChipProps;
  myCoins?: ReactNode;
}>;

const TIMEFRAMES: readonly SegItem<TrendingTimeframe>[] = [
  { value: "1m", label: <span>1m</span>, "aria-label": "1 minute" },
  { value: "5m", label: <span>5m</span>, "aria-label": "5 minutes" },
  { value: "1h", label: <span>1h</span>, "aria-label": "1 hour" },
  { value: "6h", label: <span>6h</span>, "aria-label": "6 hours" },
  { value: "24h", label: <span>24h</span>, "aria-label": "24 hours" },
];

const SCOPES: readonly SegItem<TrendingScope>[] = [
  { value: "all", label: <span>All</span> },
  { value: "blast", label: <span>Blast</span> },
  { value: "sui", label: <span>Sui</span> },
];

/** Trending's controls on the phone, above its list: the timeframe, which coins rank, and the Following filter. */
export function TrendingBar({ timeframe, onTimeframe, timeframes, unavailable = [], scope = "all", onScope, following, myCoins }: TrendingBarProps) {
  const shown = timeframes ? new Set(timeframes) : null;
  const off = new Set(unavailable);
  const items = TIMEFRAMES.filter(({ value }) => (!shown || shown.has(value)) && !off.has(value));
  const bar = (
    <div className="tr-bar">
      <Seg aria-label="Timeframe" className={clsx(kitSlots.trendingTimeframe, controls.control)} items={items} onValueChange={onTimeframe} value={timeframe} />
      {onScope ? <Seg aria-label="Coins" className={clsx(kitSlots.trendingScope, controls.control)} items={SCOPES} onValueChange={onScope} value={scope} /> : null}
    </div>
  );
  // The chip sits outside the board's bar, so a lone timeframe keeps the bar's own compact size.
  if (following && myCoins) return <div className={clsx(styles.row, styles.split)}>
    {bar}
    <div className={styles.personal}><FollowingChip {...following} />{myCoins}</div>
  </div>;
  return following ? <div className={styles.row}>{bar}<FollowingChip {...following} iconOnly /></div> : bar;
}
