"use client";

import { Seg, type SegItem } from "../../../kit/Seg.tsx";

export type TrendingTimeframe = "5m" | "1h" | "6h" | "24h";
export type TrendingScope = "all" | "blast" | "sui";

export type TrendingBarProps = Readonly<{
  timeframe: TrendingTimeframe;
  onTimeframe: (timeframe: TrendingTimeframe) => void;
  /** Which coins rank: every coin, Blast launches only, or other Sui coins. */
  scope: TrendingScope;
  onScope: (scope: TrendingScope) => void;
}>;

const TIMEFRAMES: readonly SegItem<TrendingTimeframe>[] = [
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

/** Trending's controls on the phone, above its list: the timeframe and which coins rank. */
export function TrendingBar({ timeframe, onTimeframe, scope, onScope }: TrendingBarProps) {
  return (
    <div className="tr-bar">
      <Seg aria-label="Timeframe" className="tr-tf" items={TIMEFRAMES} onValueChange={onTimeframe} value={timeframe} />
      <Seg aria-label="Coins" className="tr-scp" items={SCOPES} onValueChange={onScope} value={scope} />
    </div>
  );
}
