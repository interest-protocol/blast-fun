"use client";

import type { MouseEvent } from "react";

import type { OwnTrade } from "#web/components/blast-feel/trade-show.ts";
import { CheckIcon, CloseIcon } from "../../../Icons.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { roundFace, type roundsSize, type Round, type RoundCoin, type Rounds, type TradesEnd } from "./blast-mode-rounds.ts";
import styles from "./BlastModeTrades.module.css";
import { TradeLight } from "./BuyMode.tsx";

export type BlastModeTradesProps = Readonly<{
  /** The wallet's trades, each on its coin. */
  trades: readonly OwnTrade[];
  /** The same trades by the transaction they leave in. */
  rounds: Rounds;
  /** How much room the rounds take, null for a coin alone. */
  size: ReturnType<typeof roundsSize>;
  /** Takes out a trade that still waits. */
  onTakeOut: (id: number) => void;
}>;

/** The trades on their way: a coin alone with its own light, several as the transaction they leave in, and behind those the coins that gather for the next one. */
export function BlastModeTrades({ trades, rounds, size, onTakeOut }: BlastModeTradesProps) {
  if (size) {
    const { out, next } = rounds;
    return <span className={styles.trades} data-rounds={size}>
      {[out, next].map((round) => round && <RoundView behind={round === next && out !== null} key={round.id} onTakeOut={onTakeOut} round={round} />)}
    </span>;
  }
  const shown = trades.length > 3 ? trades.slice(-2) : trades;
  return <span aria-hidden="true" className={styles.trades}>
    {trades.length > shown.length && <b>+{trades.length - shown.length}</b>}
    {shown.map((trade) => <Coins coins={[trade]} end={trade.end ?? "wait"} key={trade.id} side={trade.side} />)}
  </span>;
}

/** One transaction: its coins, and beside them in two or three words what it is doing. The coins `behind` another only wait. */
function RoundView({ round, behind, onTakeOut }: Pick<BlastModeTradesProps, "onTakeOut"> & Readonly<{ round: Round; behind: boolean }>) {
  const { end, side, words } = roundFace(round);
  return <span className={styles.round} data-behind={behind ? "" : undefined}>
    <Coins coins={round.coins} end={end} onTakeOut={onTakeOut} side={side} />
    {!behind && round.coins.length > 1 && <span aria-hidden="true" className={styles.words}>{words}</span>}
  </span>;
}

type Coin = Pick<RoundCoin, "id" | "coin" | "symbol" | "iconUrl"> & Partial<Pick<RoundCoin, "state">>;
type CoinsProps = Partial<Pick<BlastModeTradesProps, "onTakeOut">> & Readonly<{ coins: readonly Coin[]; end: TradesEnd; side: "buy" | "sell" }>;

/** Coins side by side. Those that gather are buttons, each of them as long as there is room; the others have one light round them all, then one check or cross. */
function Coins({ coins, end, side, onTakeOut }: CoinsProps) {
  // The first of many: "+5" stands for them where they have no room, and once they are on their way.
  const counted = coins.length > 4 ? coins.length - 3 : 0;
  const take = end === "gather" ? onTakeOut : undefined;
  return <span aria-hidden={take ? undefined : true} className={styles.coins} data-end={end} data-side={side}>
    {counted > 0 && <b aria-hidden="true">+{counted}</b>}
    {coins.map((coin, at) => {
      // When none of them was traded, one cross says it for all.
      const not = coin.state === "not_bought" && end !== "failed";
      return <span className={styles.coin} data-counted={at < counted ? "" : undefined} data-not={not ? "" : undefined} key={coin.id}>
        <CoinPicture coin={coin} onTakeOut={take} />
        {(take || not) && <span aria-hidden="true" className={styles.cross}><CloseIcon /></span>}
      </span>;
    })}
    <Ring end={end} />
  </span>;
}

/** The button on the coin after this one, else the one before. */
function beside(button: HTMLElement): HTMLElement | null | undefined {
  const coin = button.parentElement;
  return (coin?.nextElementSibling ?? coin?.previousElementSibling)?.querySelector("button");
}

function CoinPicture({ coin: { id, coin, symbol, iconUrl }, onTakeOut }: Pick<CoinsProps, "onTakeOut"> & Readonly<{ coin: Coin }>) {
  const picture = <Tile className={styles.picture} decorative face src={iconUrl} symbol={symbol} toneKey={coin} />;
  if (!onTakeOut) return picture;
  const name = `Take ${symbol} out`;
  const takeOut = ({ currentTarget, detail }: MouseEvent<HTMLButtonElement>) => {
    // The second click of a double click would hit the coin that moved up.
    if (detail > 1) return;
    // From the keyboard (no click count) the next coin is one press away. After a click, Space must not take out another.
    if (detail === 0) beside(currentTarget)?.focus();
    onTakeOut(id);
  };
  return <IconButton aria-label={name} className={styles.take} onClick={takeOut} title={name}>{picture}</IconButton>;
}

function Ring({ end }: Readonly<{ end: TradesEnd }>) {
  if (end === "gather") return null;
  if (end === "wait") return <TradeLight />;
  return <>
    <i className={styles.closed} />
    {end !== "unknown" && <span className={styles.mark}>{end === "confirmed" ? <CheckIcon /> : <CloseIcon />}</span>}
  </>;
}
