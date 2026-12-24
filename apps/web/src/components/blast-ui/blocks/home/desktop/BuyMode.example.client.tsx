"use client";

import clsx from "clsx";
import { useState } from "react";
import { createStore } from "zustand/vanilla";

import { KitDefs } from "../../../kit/icons-coin.tsx";
import { BuyModeBar, BuyModeFace } from "./BuyMode.tsx";
import type { BuyModeCoin, BuyModeNews, BuyModeSide, BuyModeView } from "./buy-mode.ts";
import { BuyModeFaces, type BuyModeRegister } from "./buy-mode-faces.ts";
import type { DesktopCoin } from "./coin.ts";
import { DesktopCoinCard, DesktopCoinGrid } from "./DesktopCoinCard.tsx";
import { DesktopCoinRow } from "./DesktopCoinRow.tsx";
import { DesktopTrending } from "./DesktopTrending.tsx";
import { GRADUATED_LANE, NEW_LANE, QUICK_BUY_2_SUI } from "./example-coins.ts";
import { BOARD_TRENDING } from "./example-trending-data.ts";
import styles from "./example-home.module.css";

const none = () => undefined;
const SIDE: BuyModeSide = { steps: [], covered: 0, send: none };
const mode = ({ key, symbol, href }: Pick<DesktopCoin, "key" | "symbol" | "href">): BuyModeCoin => ({ key, symbol, href, terms: "", buy: SIDE, sell: SIDE });

const HELD = { held: true, onSell: none, slippagePct: 1, out: "SUI" } as const;

/** A held buy, a sale just sent, a press that sends nothing, and a coin nobody presses. */
const VIEWS: readonly BuyModeView[] = [
  { side: "buy", text: "Buy 4 SUI", step: 1, steps: 4 },
  { side: "sell", text: "Sell 100%", into: "SUI", step: 3, steps: 4, sent: true },
  { note: "You don’t hold this coin" },
];

/** Every line a coin can answer with, on the narrowest coin. */
const NOTES = ["Nothing sent", "Click again", "Changed, nothing sent", "Not enough, nothing sent", "Blast mode needs a mouse", "Press Esc to open coins", "Trade on its way", "Set a Buy preset first", "Reading your balance", "Choose a different payout currency"];

export function BuyModeNotes() {
  const register: BuyModeRegister = (_, face) => {
    face.show({ note: face.coin().key });
    return none;
  };
  return <BuyModeFaces value={register}>
    <div className={styles.lane}><div className={styles.stack}>
      {NOTES.map((note) => <div className={styles.box} key={note}><BuyModeFace coin={mode({ key: note, symbol: "CAT", href: "" })} /></div>)}
    </div></div>
  </BuyModeFaces>;
}

/** Buy mode with every state still, on the real coins. */
export function BuyModeExample({ as }: Readonly<{ as: "rows" | "cards" | "table" }>) {
  const table = BOARD_TRENDING.slice(0, 5);
  const coins = { rows: NEW_LANE.slice(0, 4), cards: GRADUATED_LANE.slice(0, 4), table: table.map((row) => row.coin) }[as];
  const register: BuyModeRegister = (_, face) => {
    face.show(VIEWS[coins.findIndex(({ key }) => key === face.coin().key)] ?? null);
    return none;
  };
  const [news] = useState(() => createStore<BuyModeNews>()(() => as === "rows" ? { symbol: "CAT", view: VIEWS[0]! } : null));
  const shared = (coin: DesktopCoin) => ({ buyMode: mode(coin), coin, onQuickBuy: none, quickBuy: QUICK_BUY_2_SUI, quickSell: HELD });
  return <BuyModeFaces value={register}>
    <KitDefs />
    {as === "rows" && <div className={styles.lane}><div className={styles.stack}>
      {coins.map((coin) => <DesktopCoinRow {...shared(coin)} key={coin.key} lane="new" />)}
    </div></div>}
    {as === "cards" && <div className={styles.grid}><DesktopCoinGrid label="Coins">
      {coins.map((coin) => <DesktopCoinCard {...shared(coin)} key={coin.key} />)}
    </DesktopCoinGrid></div>}
    {as === "table" && <div className={clsx("tr", styles.table)}>
      <DesktopTrending label="Trending coins, 1 hour" liquidity onQuickBuy={none} onSort={none} other="24h" sort={null} timeframe="1h"
        rows={table.map((row) => ({ ...row, buyMode: mode(row.coin) }))} />
    </div>}
    <BuyModeBar on news={news} amount="2" coin="SUI" onExit={none} />
  </BuyModeFaces>;
}
