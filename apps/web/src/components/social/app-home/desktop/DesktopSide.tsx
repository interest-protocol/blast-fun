"use client";

import { useState } from "react";

import { SidePanels, type SideCoin, type SidePanelsProps } from "#web/components/blast-ui/blocks/home/desktop/SidePanels.tsx";
import type { DesktopPortfolioCoin } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import { cents, HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";

import type { Board } from "../app-home-live.ts";
import type { LiveFigures } from "../app-home-model.ts";
import { sideTrade, type LiveTrade } from "../live-trades-model.ts";
import { heldUsd, smallHolding } from "../portfolio/portfolio-model.ts";
import type { Portfolio } from "../portfolio/use-portfolio.tsx";
import type { HomeTickerTrade } from "../use-home-board.ts";
import { useLiveTrades } from "../use-live-trades.ts";
import { useHidesOwn } from "../use-own-wallets.ts";

/** The most coins the panel lists, so Live keeps most of the side. The rest are one press away. */
const COINS_SHOWN = 5;

const sideCoin = ({ key, symbol, logo, toneKey, href, value, gain }: DesktopPortfolioCoin): SideCoin => ({
  key, symbol, logo, toneKey, href, value, gain: gain && { amount: gain.amount, dir: gain.dir },
});

/** What the viewer holds, as the panel lists it; undefined for a visitor. */
function yourCoins(portfolio: Portfolio, guest: boolean): SidePanelsProps["coins"] {
  const { coins, desktop, hidden, holdingsMessage, state } = portfolio;
  // A failed read says so in the header and in the portfolio. Here Live takes the room.
  if (guest || state.status === "unavailable" || (holdingsMessage && !coins)) return undefined;
  // Cash is not a coin you picked, and it has no buy of its own (`DesktopPortfolioCoin.buy`).
  const rows = coins && desktop?.coins ? desktop.coins.filter(({ buy, dust }) => buy && !dust) : null;
  const worth = coins?.reduce((sum, coin) => sum + (smallHolding(coin) ? 0 : heldUsd(coin) ?? 0), 0) ?? 0;
  return {
    rows: rows && rows.slice(0, COINS_SHOWN).map(sideCoin), total: hidden ? HIDDEN_AMOUNT : cents(worth),
    more: Math.max(0, (rows?.length ?? 0) - COINS_SHOWN), onMore: portfolio.toggle,
  };
}

/** Home's right side on a wide screen: what you hold, above everyone's trades as they land. */
export function DesktopSide({ portfolio, guest, board, figuresOf, latest, nowMs, on, onHide, signIn }: Readonly<{
  portfolio: Portfolio;
  guest: boolean;
  board: Board | null;
  figuresOf: (coin: AppHomeCoin) => LiveFigures;
  latest: HomeTickerTrade | null;
  nowMs: number;
  /** The panels are on screen, so their trades are read. */
  on: boolean;
  onHide: () => void;
  signIn: () => void;
}>) {
  const [wanted, setFollowing] = useState(false);
  const following = wanted && !guest;
  const { trades, names, onRetry } = useLiveTrades({ board, figuresOf, latest, on, following });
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
