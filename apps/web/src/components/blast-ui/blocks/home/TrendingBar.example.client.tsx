"use client";

import { useState } from "react";
import { LaunchFilterControls } from "./LaunchFilterControls.tsx";
import { TrendingBar, type TrendingBarProps, type TrendingTimeframe } from "./TrendingBar.tsx";
import type { TrendingListKey } from "./trending-orders.ts";

export type TrendingBarStart = Readonly<{ list?: TrendingListKey; timeframe?: TrendingTimeframe; held?: boolean; followed?: boolean; worth?: string }>;

/** The bar's own choices, as Home keeps them: your own coins have figures over 1h and 24h only, so the pick falls to the one that covers it. */
export function useTrendingBarExample(start: TrendingBarStart = {}): Omit<TrendingBarProps, "frame"> {
  const [list, setList] = useState<TrendingListKey>(start.list ?? "trending");
  const [picked, setPicked] = useState<TrendingTimeframe>(start.timeframe ?? "1h");
  const [held, setHeld] = useState(start.held ?? false);
  const [followed, setFollowed] = useState(start.followed ?? false);
  const own = held || followed;
  return {
    list, onList: setList, onTimeframe: setPicked,
    timeframe: own ? (picked === "6h" || picked === "24h" ? "24h" : "1h") : picked,
    unavailable: own ? ["1m", "5m", "6h"] : undefined,
    filters: <LaunchFilterControls followed={followed} held={held} label="Filter Trending" onFollowed={() => setFollowed(!followed)} onHeld={() => setHeld(!held)} worth={start.worth} />,
  };
}

export function TrendingBarExample({ frame, ...start }: TrendingBarStart & Pick<TrendingBarProps, "frame">) {
  return <TrendingBar frame={frame} {...useTrendingBarExample(start)} />;
}
