"use client";

import { SellReturn } from "../../SellReturn.tsx";
import { popView, type TradePop } from "./desktop/coin.ts";
import styles from "./TradeRise.module.css";

/** An amount this long would run into the coin's name, so the trade shows its side alone. The link still says it whole. */
const LONGEST = 12;

/**
 * A trade that just landed: its size rises beside the coin's price and is gone. Nothing else on the row or card lights up or
 * moves. It goes inside the price it belongs to, or, `over` the change at the other end of a card's price line, beside it.
 * A new fill replays the motion; a sell's late return joins the one on screen.
 */
export function TradeRise({ pop, over = false }: Readonly<{ pop?: TradePop | null; over?: boolean }>) {
  if (!pop) return null;
  const { text: exact, tier } = popView(pop);
  // From $100 the cents only take room.
  const text = exact.replace(/(\d{3})\.\d\d$/, "$1");
  return (
    <span aria-hidden="true" className={styles.rise} data-over={over || undefined} data-side={pop.side} data-slow={pop.sellPosition ? "" : undefined} data-tier={tier} data-trade-rise="" key={pop.id}>
      <span>{text.length > LONGEST ? pop.side === "buy" ? "Buy" : "Sell" : text}</span>
      {pop.side === "sell" && <SellReturn value={pop.sellReturn} />}
    </span>
  );
}
