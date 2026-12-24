"use client";

import { useRef, useState } from "react";
import { createStore } from "zustand/vanilla";

import type { BuyModeNews } from "../desktop/buy-mode.ts";
import { PortfolioTotal } from "../desktop/DesktopPortfolio.tsx";
import type { BoardFilter } from "./board-seats.ts";
import { BoardSquare } from "./BoardSquare.tsx";
import { BoardSquares } from "./BoardSquares.tsx";
import { BoardBalance, BoardHints, BoardNews, BoardView, BoardWarning, type BoardHand, type BoardSide } from "./BoardView.tsx";
import { EXAMPLE_COINS, EXAMPLE_SQUARES } from "./example-board.ts";

const none = () => undefined;
const AMOUNTS = { buy: "1 SUI", sell: "25%" };
const COINS = EXAMPLE_SQUARES.map(({ rank }) => rank);
const PORTFOLIO = { total: "$29.39", today: { dir: "up", amount: "26.1%" }, todayUsd: "$6.10" } as const;

/** The whole board. Its controls work; nothing can be bought or sold. */
export function BoardViewExample({ hand, first = "buy", now = null, warning }: Readonly<{ hand: BoardHand; first?: BoardSide; now?: BuyModeNews; warning?: string }>) {
  const popup = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(first);
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [news] = useState(() => createStore<BuyModeNews>()(() => now));
  return (
    <BoardView
      amounts={AMOUNTS} filter={filter} hand={hand} onExit={none} onFilter={setFilter} onGone={none} onPreset={none} onShown={none} onSide={setSide} open popup={popup} side={side}
      money={<PortfolioTotal portfolio={PORTFOLIO} stacked><BoardBalance balance="42.5" coin="SUI" /></PortfolioTotal>}
      says={<BoardNews news={news}>{warning ? <BoardWarning>{warning}</BoardWarning> : <BoardHints amounts={AMOUNTS} hand={hand} side={side} />}</BoardNews>}
    >
      <BoardSquares coins={COINS} empty={null} filter={filter} label="Coins" nowMs={0} square={(key, w, h) => <BoardSquare coin={EXAMPLE_COINS.get(key)!} h={h} w={w} />} />
    </BoardView>
  );
}
