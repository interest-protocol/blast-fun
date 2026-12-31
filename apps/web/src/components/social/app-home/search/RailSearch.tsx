"use client";

import { useCallback, useState } from "react";
import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { followingColumn } from "../app-home-following.ts";
import { homeCoinView, rankedHomeCoinView } from "../home-coin-view.ts";
import { useRowFigures } from "../use-home-rows.ts";
import { useTrendingPage } from "../use-trending-page.ts";
import { HomeSearch } from "./HomeSearch.tsx";
import { searchHomeCoin } from "./search-panel-model.ts";

/** Mounted only while the general search is open away from Home’s toolbar. */
export default function RailSearch({ trading, opener, onClosed }: Readonly<{
  trading: boolean; opener: HTMLElement | null; onClosed: () => void;
}>) {
  const [started] = useState(() => Date.now());
  const nowMs = useNow(started, 30_000);
  const page = useTrendingPage("24h", "trending", HOME_PAGE_DEFAULT, true, trading);
  const { figuresOf } = useRowFigures(page.rows, { window: "24h", nowMs, rankMetrics: page.rankMetrics, trending: true });
  const coins = useCallback(() => page.entries.map(row => "activity" in row
    ? searchHomeCoin(homeCoinView(row, figuresOf(row), { column: followingColumn(row), hot: true, nowMs }), row, nowMs)
    : rankedHomeCoinView(row, nowMs)), [page.entries, figuresOf, nowMs]);
  return <HomeSearch hotkey="" external={{ opener, onClosed }} coins={coins} nowMs={nowMs} />;
}
