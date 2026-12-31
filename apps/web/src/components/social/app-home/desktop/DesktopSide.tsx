"use client";

import { useState } from "react";

import { personName } from "@blast/core/lib/format.ts";
import { CoinFollow } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import { SidePanel } from "#web/components/blast-ui/blocks/home/desktop/SidePanel.tsx";
import { LEADERBOARD_PATH, profilePath } from "#web/components/blast-ui/nav.ts";
import { readableUsd } from "#web/lib/market-format.ts";

import { PostFollow } from "../../post/PostFollow.tsx";
import type { Board } from "../app-home-live.ts";
import type { LiveBy } from "../app-home-model.ts";
import type { HomeTickerTrade } from "../use-home-board.ts";
import type { HomeController } from "../use-home-controller.ts";
import { useShownTrades, useViewers } from "../use-shown-trades.ts";
import { useWeekTraders } from "./use-week-traders.ts";

type Side = Readonly<{
  guest: boolean;
  /** The panel is on screen, so what it shows is read. */
  on: boolean;
  onHide: () => void;
  signIn: () => void;
}>;

const DAY_MS = 86_400_000;

/** Home's right side on a wide screen: trades as they land. */
export function DesktopSide({ home, guest, board, latest, nowMs, on, onHide, signIn }: Side & Readonly<{
  home: Pick<HomeController, "live" | "setLive">;
  board: Board | null;
  latest: HomeTickerTrade | null;
  nowMs: number;
}>) {
  // Until the reader picks, it opens on Following when somebody or a coin they follow traded in the last day.
  const [opensOn, setOpensOn] = useViewers<LiveBy | null>(null);
  const by = guest ? "all" : home.live ?? opensOn;
  const following = by !== "all";
  // The trades under the reader's pointer stay where they are. New ones wait above until it leaves.
  const [still, setStill] = useState(false);
  const { trades, line, failed, onRetry } = useShownTrades({ board, latest, on, following, still, nowMs });
  if (by === null && (trades || failed)) setOpensOn(trades?.some(({ atMs }) => atMs > nowMs - DAY_MS) ? "following" : "all");
  return <SidePanel onHide={onHide} trades={{
    rows: by && trades && trades.map(line),
    following: by === "following", onRetry: by ? onRetry : undefined,
    onFollowing: (next) => next && guest ? signIn() : home.setLive(next ? "following" : "all"),
    onHold: setStill,
  }} />;
}

/** How many traders the panel names. The whole ranking is a press away. */
const TRADERS_SHOWN = 8;

/** The same side on the Theses tab, whose feed already has the trades: who made the most in seven days, to follow. */
export function ThesesSide({ guest, on, onHide, signIn }: Side) {
  const traders = useWeekTraders(on);
  const rows = traders?.slice(0, TRADERS_SHOWN).map(({ actor, pnl_usd }) => ({
    key: actor.callsign, name: personName(actor), src: actor.avatar_url, href: profilePath(actor.callsign), profit: readableUsd(pnl_usd),
    follow: guest ? <CoinFollow callsign={actor.callsign} following={false} onToggle={signIn} /> : <PostFollow callsign={actor.callsign} persistent />,
  }));
  return <SidePanel
    onHide={onHide}
    // A server without the list, or a week nobody made money in: no card, never an empty one.
    traders={rows?.length === 0 ? undefined : { rows: rows ?? null, allHref: LEADERBOARD_PATH }}
  />;
}
