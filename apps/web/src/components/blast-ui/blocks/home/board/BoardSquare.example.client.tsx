"use client";

import { useEffect } from "react";

import { showTrade } from "#web/components/blast-feel/trade-show.ts";
import { BuyModeFaces, type BuyModeRegister } from "../desktop/buy-mode-faces.ts";
import type { BuyModeView } from "../desktop/buy-mode.ts";
import { BoardSquare } from "./BoardSquare.tsx";
import { EXAMPLE_COINS, EXAMPLE_WALLET } from "./example-board.ts";
import styles from "./example-board.module.css";

const none = () => undefined;

/** One of Home's made-up coins as a square nobody can trade on. `says` is what a press shows on it. */
export function ExampleSquare({ at, w, h, says = null }: Readonly<{ at: string; w: number; h: number; says?: BuyModeView }>) {
  const { coin, trades } = EXAMPLE_COINS.get(at)!;
  const register: BuyModeRegister = (_, face) => {
    face.show(says);
    return none;
  };
  return <BuyModeFaces value={register}><BoardSquare coin={coin} h={h} trades={trades} w={w} /></BuyModeFaces>;
}

const PRESSES: readonly Readonly<{ at: string; says?: BuyModeView }>[] = [
  { at: "PICO", says: { side: "buy", text: "Buy 4 SUI", step: 1, steps: 4 } },
  { at: "SNOW", says: { side: "sell", text: "Sell 75%", into: "SUI", step: 2, steps: 4 } },
  { at: "STONE", says: { note: "Not enough, nothing sent" } },
  { at: "AUG", says: { note: "The price moved too far. Nothing was sold.", failed: true } },
  // These two are on their way.
  { at: "RCLUB" },
  { at: "MOON" },
];
const SIZES = [["big", 160, 160], ["wide", 208, 96], ["least", 72, 72]] as const;

/** A press held on a square, what it says when nothing was sent, a coin being bought and one being sold, each in three sizes. */
export function BoardSquareTrades() {
  useEffect(() => {
    const buying = EXAMPLE_COINS.get("RCLUB")!.trades;
    const selling = EXAMPLE_COINS.get("MOON")!.trades;
    const ends = [
      showTrade({ side: "buy", coin: buying.coinType, symbol: buying.symbol, wallet: EXAMPLE_WALLET, amount: "2 SUI" }),
      showTrade({ side: "sell", coin: selling.coinType, symbol: selling.symbol, wallet: EXAMPLE_WALLET, amount: "25%", into: "SUI" }),
    ];
    return () => { for (const end of ends) end("unknown"); };
  }, []);
  return SIZES.map(([size, w, h]) => (
    <div className={styles.row} key={size}>
      {PRESSES.map(({ at, says }) => <div className={styles[size]} key={at}><ExampleSquare at={at} h={h} says={says} w={w} /></div>)}
    </div>
  ));
}
