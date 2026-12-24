"use client";

import clsx from "clsx";
import { useEffect, type CSSProperties } from "react";

import { showTrade, useOwnTrade } from "#web/components/blast-feel/trade-show.ts";
import { KitDefs } from "../../../kit/icons-coin.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { BlastModeBarExample } from "./BlastModeBar.example.client.tsx";
import { BuyModeFace, BuyModePicture, BuyModeWords, PayLogo, TradeLight } from "./BuyMode.tsx";
import { buyModeSlots } from "./buy-mode-slots.ts";
import type { BuyModeCoin, BuyModeSide, BuyModeView } from "./buy-mode.ts";
import { BuyModeFaces, type BuyModeRegister } from "./buy-mode-faces.ts";
import type { DesktopCoin } from "./coin.ts";
import { DesktopCoinCard, DesktopCoinGrid } from "./DesktopCoinCard.tsx";
import { DesktopCoinRow } from "./DesktopCoinRow.tsx";
import { DesktopTrending } from "./DesktopTrending.tsx";
import { GRADUATED_LANE, NEW_LANE, QUICK_BUY_2_SUI } from "./example-coins.ts";
import { BOARD_TRENDING } from "./example-trending-data.ts";
import styles from "./example-home.module.css";

const none = () => undefined;
const WALLET = "0xexample";
const SIDE: BuyModeSide = { steps: [], covered: 0, send: none };
const mode = ({ key, symbol, href, logo }: Pick<DesktopCoin, "key" | "symbol" | "href" | "logo">, held: boolean | null = true): BuyModeCoin => ({ key, coinType: key, symbol, logo, href, held, readAt: 1, wallet: WALLET, terms: "", setting: { buy: "", sell: "" }, buy: SIDE, sell: SIDE });

const HELD = { held: true, onSell: none, slippagePct: 1, out: "SUI" } as const;

/** The mouse held on a coin to buy, on another to sell. A third coin is being bought and a fourth one sold; the wallet does not hold the last one. */
const VIEWS: readonly BuyModeView[] = [
  { side: "buy", text: "Buy 4 SUI", step: 1, steps: 4 },
  { side: "sell", text: "Sell 75%", into: "SUI", step: 2, steps: 4 },
];

/** What a buy sets around its light. */
const TONE = { "--tone": "var(--pink-accent)", "--tone-hi": "var(--pink-text)", "--rd-edge": "var(--rd-s)" } as CSSProperties;

/** Every line a coin can answer with, on the narrowest coin. */
const NOTES = ["Buy canceled", "Sell canceled", "Click again", "Page moved, click again", "Changed, click again", "Not enough USDC", "Blast mode needs a mouse", "Press Esc to open coins", "Already buying, one click is enough", "You hold no CAT", "Getting ready", "Type an amount first", "Reading your balance", "Choose a different payout currency"];

export function BuyModeNotes() {
  const register: BuyModeRegister = (_, face) => {
    face.show({ note: face.coin().key });
    return none;
  };
  return <BuyModeFaces value={register}>
    <div className={styles.lane}><div className={styles.stack}>
      {NOTES.map((note) => <div className={styles.box} key={note}><BuyModeFace coin={mode({ key: note, symbol: "CAT", href: "", logo: null })} /></div>)}
    </div></div>
  </BuyModeFaces>;
}

/** A coin's picture and words from the click to the answer, played again with each press. */
export function BuyModeParts() {
  const coin = { wallet: WALLET, coinType: "parts" };
  const is = useOwnTrade(coin.wallet, coin.coinType)?.end;
  const play = (side: "buy" | "sell") => {
    const end = showTrade({ side, coin: coin.coinType, symbol: "CAT", wallet: WALLET, amount: side === "buy" ? "2 SUI" : "25%", into: "SUI" });
    setTimeout(() => end("confirmed"), 1_600);
  };
  return <div className={styles.stack}>
    <div data-own-trade={is === "confirmed" ? "done" : "wait"}>
      <span className={buyModeSlots.picture}><Tile decorative face src={null} symbol="CAT" toneKey="CAT" /><BuyModePicture coin={coin} /></span>
      <span className={buyModeSlots.lines}><b className={buyModeSlots.name}>CAT</b><BuyModeWords coin={coin} /></span>
    </div>
    <div><KitButton onClick={() => play("buy")} size="sm">Buy</KitButton> <KitButton onClick={() => play("sell")} size="sm">Sell</KitButton></div>
    <div><PayLogo coin="SUI" /> <PayLogo coin="USDC" /></div>
    <div className={styles.box} style={TONE}><TradeLight /></div>
  </div>;
}

/** Blast mode with every state still, on the real coins. */
export function BuyModeExample({ as }: Readonly<{ as: "rows" | "cards" | "table" }>) {
  const table = BOARD_TRENDING.slice(0, 6);
  const coins = { rows: [...NEW_LANE, ...GRADUATED_LANE].slice(0, 6), cards: [...GRADUATED_LANE, ...NEW_LANE].slice(0, 6), table: table.map((row) => row.coin) }[as];
  const register: BuyModeRegister = (_, face) => {
    face.show(VIEWS[coins.findIndex(({ key }) => key === face.coin().key)] ?? null);
    return none;
  };
  const [, , buying, selling] = coins;
  useEffect(() => {
    const trades = [buying && { coin: buying, side: "buy", amount: "2 SUI" } as const, selling && { coin: selling, side: "sell", amount: "25%", into: "SUI" } as const];
    const ends = trades.map((trade) => trade && showTrade({ ...trade, coin: trade.coin.key, symbol: trade.coin.symbol, iconUrl: trade.coin.logo, wallet: WALLET }));
    return () => { for (const end of ends) end?.("unknown"); };
  }, [buying, selling]);
  const modeOf = (coin: DesktopCoin) => mode(coin, coin !== coins[2] && coin !== coins.at(-1));
  const shared = (coin: DesktopCoin) => ({ buyMode: modeOf(coin), coin, onQuickBuy: none, quickBuy: QUICK_BUY_2_SUI, quickSell: HELD });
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
        rows={table.map((row) => ({ ...row, buyMode: modeOf(row.coin) }))} />
    </div>}
    <BlastModeBarExample news={as === "rows" ? { symbol: "CAT", view: VIEWS[0]! } : null} wallet={WALLET} />
  </BuyModeFaces>;
}
