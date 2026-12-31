"use client";

import { useState } from "react";

import { SidePanels } from "#web/components/blast-ui/blocks/home/desktop/SidePanels.tsx";

import type { Board } from "../app-home-live.ts";
import { sideTrade, type LiveTrade } from "../live-trades-model.ts";
import type { Portfolio } from "../portfolio/use-portfolio.tsx";
import type { HomeTickerTrade } from "../use-home-board.ts";
import { useLiveTrades } from "../use-live-trades.ts";
import { useHidesOwn } from "../use-own-wallets.ts";
import { yourCoins } from "./your-coins.ts";

/** Home's right side on a wide screen: what you hold, above everyone's trades as they land. */
export function DesktopSide({ portfolio, guest, board, latest, nowMs, on, onHide, signIn }: Readonly<{
  portfolio: Portfolio;
  guest: boolean;
  board: Board | null;
  latest: HomeTickerTrade | null;
  nowMs: number;
  /** The panels are on screen, so their trades are read. */
  on: boolean;
  onHide: () => void;
  signIn: () => void;
}>) {
  const [wanted, setFollowing] = useState(false);
  const following = wanted && !guest;
  const { trades, names, onRetry } = useLiveTrades({ board, latest, on, following });
  const hides = useHidesOwn();
  // The trades under the reader's pointer stay where they are. New ones wait above until it leaves.
  const [held, setHeld] = useState<readonly LiveTrade[] | null>(null);
  const shown = held ?? trades;
  return <SidePanels
    coins={yourCoins(portfolio, guest)}
    onHide={onHide}
    trades={{
      rows: shown && shown.map((trade) => sideTrade(trade, names, nowMs, hides)),
      following, onRetry,
      onFollowing: (next) => {
        setHeld(null);
        if (next && guest) signIn();
        else setFollowing(next);
      },
      onHold: (on) => setHeld(on ? held ?? trades : null),
    }}
  />;
}
