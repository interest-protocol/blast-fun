"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { DisclosureButton } from "../../../kit/DisclosureButton.tsx";
import { TradeLine, type TradeLineModel } from "../TradeLine.tsx";
import styles from "./FeedTrades.module.css";

export type FeedTrade = Readonly<{ trade: TradeLineModel; buy: ReactNode; fresh?: boolean }>;

/** Trades between two theses: a line each, and past the first few one line that opens the rest under it, so it stays where it was pressed. */
export function FeedTrades({ rows, folded, open, onOpen, grid }: Readonly<{
  /** The lines shown: every one once it is open. */
  rows: readonly FeedTrade[];
  /** How many stay behind the last line while it is closed. */
  folded: number;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** A card of its own, among a grid's cards. */
  grid: boolean;
}>) {
  const lines = (some: readonly FeedTrade[]) => <ul className={styles.rows}>
    {some.map(({ trade, buy, fresh }) => <li className={styles.row} data-list-row={trade.id} data-side={trade.side} key={trade.id}>
      <TradeLine buy={buy} fresh={fresh} trade={trade} variant="feed" />
    </li>)}
  </ul>;
  const first = open ? rows.length - folded : rows.length;
  return <div className={clsx(styles.run, grid && styles.card)} data-trades="">
    {lines(rows.slice(0, first))}
    {folded > 0 && <div className={styles.fold}><DisclosureButton aria-expanded={open} className={styles.more} onClick={() => onOpen(!open)} variant="ghost">
      {open ? "Show fewer trades" : `${folded} more ${folded === 1 ? "trade" : "trades"}`}
    </DisclosureButton></div>}
    {open && folded > 0 && lines(rows.slice(first))}
  </div>;
}
