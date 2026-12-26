"use client";

import { useState } from "react";

import type { Move } from "#web/components/blast-ui/kit/Delta.tsx";
import { shorterPeriod } from "#web/lib/home-window.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";

import { homeCoinKey } from "../coin-home/home-model.ts";
import type { LiveFigures } from "./app-home-model.ts";
import { windowMove } from "./desktop/trending-rows.ts";
import { changeView } from "./home-coin-view.ts";
import { useTrendingPage } from "./use-trending-page.ts";

/** The day's move leads the Top 10's order (`dailyGainers`), so each coin shows it; none for a coin nobody traded. */
export function topTenMove(coin: AppHomeCoin, figures: LiveFigures, nowMs: number): Move | null {
  const change = changeView(windowMove(coin, figures, "24h", nowMs));
  const period = shorterPeriod(coin, "24h", nowMs);
  return change && { dir: change.dir, text: change.text, ...(period && { period }) };
}

/**
 * Home's Top 10, for the desktop row and the phone's strip: the API's order for the day with its paid places,
 * and that order held still while a reader is on it. `orderOnly`: a hold keeps only the order, and what a coin
 * says stays live. `refreshMs`: see `useTrendingPage`.
 */
export function useTopTen({ nowMs, live, trading, orderOnly, refreshMs }: Readonly<{
  nowMs: number;
  live: boolean;
  trading: boolean;
  orderOnly: boolean;
  refreshMs?: number;
}>) {
  const page = useTrendingPage("24h", "trending", HOME_PAGE_DEFAULT, live, trading, refreshMs);
  const pending = page.compact.length > 0;
  const leaders = pending ? [] : page.rows.slice(0, 10).map((coin, i) => ({ coin, rank: i + 1 }));
  // The clock too: a held move keeps the time it covers.
  const latest = { leaders, promoted: page.promoted, metrics: page.rankMetrics, nowMs, orderOnly };
  const [held, setHeld] = useState<typeof latest | null>(null);
  // A pointer entering during loading holds the first populated order.
  const kept = held?.leaders.length ? held : null;
  if (held && !kept && leaders.length) setHeld(latest);
  const rows = new Map(page.rows.map((coin) => [homeCoinKey(coin), coin]));
  const current = kept && { ...latest, leaders: kept.leaders.map(({ coin, rank }) => ({ coin: rows.get(homeCoinKey(coin)) ?? coin, rank })) };
  // The kind of hold changed under the reader: hold what is on screen now.
  if (current && held?.orderOnly !== orderOnly) setHeld(current);
  const shown = (orderOnly ? current : kept) ?? latest;
  return {
    page, pending, rows, shown, held: held !== null, kept: kept !== null,
    promotionClock: Math.max(nowMs, page.promotionClock),
    hold: () => setHeld(shown),
    release: () => setHeld(null),
  };
}
