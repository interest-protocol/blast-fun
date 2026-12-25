"use client";

import { useLayoutEffect, useRef, type MouseEvent } from "react";

import type { OwnTrade } from "#web/components/blast-feel/trade-show.ts";
import { CheckIcon, CloseIcon } from "../../../Icons.tsx";
import { IconButton } from "../../../kit/IconButton.tsx";
import { Tile } from "../../../kit/Tile.tsx";
import { countedOf, GATHERED_SHOWN, gatheringPlace, roundFace, type roundsSize, type Round, type RoundCoin, type Rounds, type TradesEnd } from "./blast-mode-rounds.ts";
import styles from "./BlastModeTrades.module.css";
import { SETTLE_MS } from "./buy-mode.ts";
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

/** A press on a coin that gathers. */
type TakeOut = (press: MouseEvent<HTMLButtonElement>, id: number) => void;

/** The trades on their way: a coin alone with its own light, several as the transaction they leave in, and behind those the coins that gather for the next one. */
export function BlastModeTrades({ trades, rounds, size, onTakeOut }: BlastModeTradesProps) {
  const place = gatheringPlace(rounds);
  /** When the coins that gather last moved, on the clock of the browser's events. */
  const movedAt = useRef(0);
  useLayoutEffect(() => { movedAt.current = performance.now(); }, [place]);
  const takeOut: TakeOut = ({ currentTarget, detail, timeStamp }, id) => {
    if (detail === 0) {
      // From the keyboard (no click count) the next coin is one press away. After a click, Space must not take out another.
      beside(currentTarget)?.focus();
    } else if (detail > 1 || timeStamp - movedAt.current < SETTLE_MS) {
      // At the second click of a double click, and right after the coins moved, another one may stand under the mouse.
      return;
    }
    onTakeOut(id);
  };
  if (size) {
    const { out, next } = rounds;
    return <span className={styles.trades} data-rounds={size}>
      {[out, next].map((round) => round && <RoundView behind={round === next && out !== null} key={round.id} onTakeOut={takeOut} round={round} />)}
    </span>;
  }
  const shown = trades.length > 3 ? trades.slice(-2) : trades;
  return <span aria-hidden="true" className={styles.trades}>
    {trades.length > shown.length && <b>+{trades.length - shown.length}</b>}
    {shown.map((trade) => <Coins coins={[trade]} end={trade.end ?? "wait"} key={trade.id} side={trade.side} />)}
  </span>;
}

/** One transaction: its coins, and beside them in two or three words what it is doing. The coins `behind` another only wait. */
function RoundView({ round, behind, onTakeOut }: Readonly<{ round: Round; behind: boolean; onTakeOut: TakeOut }>) {
  const { coins, end, side, words } = roundFace(round);
  return <span className={styles.round} data-behind={behind ? "" : undefined}>
    <Coins coins={coins} end={end} onTakeOut={onTakeOut} side={side} />
    {!behind && coins.length > 1 && <span aria-hidden="true" className={styles.words}>{words}</span>}
  </span>;
}

type Coin = Pick<RoundCoin, "id" | "coin" | "symbol" | "iconUrl"> & Partial<Pick<RoundCoin, "state">>;
type CoinsProps = Readonly<{ coins: readonly Coin[]; end: TradesEnd; side: "buy" | "sell"; onTakeOut?: TakeOut }>;

/** Coins side by side. Those that gather are buttons, each of them as long as there is room; the others have one light round them all, then one check or cross. */
function Coins({ coins, end, side, onTakeOut }: CoinsProps) {
  const counted = countedOf(coins.length);
  const take = end === "gather" ? onTakeOut : undefined;
  // On their way, and when too many gather, "+5" stands for the first ones at every width.
  const short = !take || coins.length > GATHERED_SHOWN;
  return <span aria-hidden={take ? undefined : true} className={styles.coins} data-end={end} data-short={short ? "" : undefined} data-side={side}>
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
  return <IconButton aria-label={name} className={styles.take} onClick={(press) => onTakeOut(press, id)} title={name}>{picture}</IconButton>;
}

function Ring({ end }: Readonly<{ end: TradesEnd }>) {
  if (end === "gather") return null;
  if (end === "wait") return <TradeLight />;
  return <>
    <i className={styles.closed} />
    {end !== "unknown" && <span className={styles.mark}>{end === "confirmed" ? <CheckIcon /> : <CloseIcon />}</span>}
  </>;
}
