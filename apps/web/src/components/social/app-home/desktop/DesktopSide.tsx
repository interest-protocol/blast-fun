"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { personName } from "@blast/core/lib/format.ts";
import { CoinFollow } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import { SidePanels } from "#web/components/blast-ui/blocks/home/desktop/SidePanels.tsx";
import { LEADERBOARD_PATH, profilePath } from "#web/components/blast-ui/nav.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { weekTradersQuery } from "../../coin-home/home-client.ts";
import { PostFollow } from "../../post/PostFollow.tsx";
import type { Board } from "../app-home-live.ts";
import type { Portfolio } from "../portfolio/use-portfolio.tsx";
import type { HomeTickerTrade } from "../use-home-board.ts";
import { useShownTrades, useViewers } from "../use-shown-trades.ts";
import { yourCoins } from "./your-coins.ts";

type Side = Readonly<{
  portfolio: Portfolio;
  guest: boolean;
  /** The panels are on screen, so what they show is read. */
  on: boolean;
  onHide: () => void;
  signIn: () => void;
}>;

/** Home's right side on a wide screen: what you hold, above everyone's trades as they land. */
export function DesktopSide({ portfolio, guest, board, latest, nowMs, on, onHide, signIn }: Side & Readonly<{
  board: Board | null;
  latest: HomeTickerTrade | null;
  nowMs: number;
}>) {
  const [wanted, setFollowing] = useViewers(false);
  const following = wanted && !guest;
  // The trades under the reader's pointer stay where they are. New ones wait above until it leaves.
  const [still, setStill] = useState(false);
  const { trades, line, onRetry } = useShownTrades({ board, latest, on, following, still, nowMs });
  return <SidePanels
    coins={yourCoins(portfolio, guest)}
    onHide={onHide}
    trades={{
      rows: trades && trades.map(line),
      following, onRetry,
      onFollowing: (next) => next && guest ? signIn() : setFollowing(next),
      onHold: setStill,
    }}
  />;
}

/** How many traders the panel names. The whole ranking is a press away. */
const TRADERS_SHOWN = 8;

/** The same side on the Theses tab, whose feed already has the trades: who made the most in seven days, to follow. */
export function ThesesSide({ portfolio, guest, on, onHide, signIn }: Side) {
  const { data, isPending } = useQuery({ ...weekTradersQuery(), enabled: on }, useAppQueryClient());
  const rows = data?.traders.slice(0, TRADERS_SHOWN).map(({ actor, pnl_usd }) => ({
    key: actor.callsign, name: personName(actor), src: actor.avatar_url, href: profilePath(actor.callsign), profit: readableUsd(pnl_usd),
    follow: guest ? <CoinFollow callsign={actor.callsign} following={false} onToggle={signIn} /> : <PostFollow callsign={actor.callsign} persistent />,
  }));
  return <SidePanels
    coins={yourCoins(portfolio, guest)}
    onHide={onHide}
    // A server without the list, or a week nobody made money in: no card, never an empty one.
    traders={rows?.length || isPending ? { rows: rows ?? null, allHref: LEADERBOARD_PATH } : undefined}
  />;
}
