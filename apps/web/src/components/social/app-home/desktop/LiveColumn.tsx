"use client";

import { useState } from "react";

import { LiveLane } from "#web/components/blast-ui/blocks/home/desktop/LiveLane.tsx";
import type { ColumnPick } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";

import type { Board } from "../app-home-live.ts";
import type { LiveBy } from "../app-home-model.ts";
import type { HomeTickerTrade } from "../use-home-board.ts";
import type { HomeController } from "../use-home-controller.ts";
import { useShownTrades, useViewers } from "../use-shown-trades.ts";

const DAY_MS = 86_400_000;

/** Trades as they land, in one of Launches' columns. */
export function LiveColumn({ home, guest, board, latest, nowMs, on, pick, signIn }: Readonly<{
  home: Pick<HomeController, "live" | "setLive">;
  guest: boolean;
  board: Board | null;
  latest: HomeTickerTrade | null;
  nowMs: number;
  /** Live feeds may open. */
  on: boolean;
  pick?: ColumnPick;
  signIn: () => void;
}>) {
  // Until the reader picks, it opens on Following when somebody or a coin they follow traded in the last day.
  const [opensOn, setOpensOn] = useViewers<LiveBy | null>(null);
  const by = guest ? "all" : home.live ?? opensOn;
  const following = by !== "all";
  // The trades under the reader's pointer stay where they are. New ones wait above until it leaves.
  const [still, setStill] = useState(false);
  const { trades, line, listed, failed, onRetry } = useShownTrades({ board, latest, on, following, still, nowMs });
  if (by === null) {
    if (trades?.some(({ atMs }) => atMs > nowMs - DAY_MS)) setOpensOn("following");
    else if (failed || (trades && listed)) setOpensOn("all");
  }
  return <LiveLane following={by === "following"} onHold={setStill} onRetry={by ? onRetry : undefined} pick={pick}
    onFollowing={(next) => next && guest ? signIn() : home.setLive(next ? "following" : "all")}
    rows={by && trades && trades.map(line)} />;
}
