"use client";

import { Button } from "@base-ui/react/button";
import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";

import { Delta } from "../../../kit/Delta.tsx";
import { Sparkline } from "../../../kit/Sparkline.tsx";
import { hasSpark } from "../../../kit/sparkline-data.ts";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import styles from "./HotCoins.module.css";

/** One card in the strip: the coin as Home already knows it, plus its line and figure. */
export type HotCoinCard = Readonly<{
  /** Stable across reads (the coin type). */
  key: string;
  /** Where the card goes. A picker leaves it out and takes `onChoose` instead. */
  href?: string;
  name: string;
  symbol: string;
  logo?: string | null;
  toneKey?: string;
  tone?: TileTone;
  /** The coin's move over the change's window, oldest first; two or more draw a line. */
  spark?: readonly number[];
  /** The line's colour, so it never disagrees with the change beside it. */
  sparkTrend?: "up" | "down" | "flat";
  /** The card's figure: market cap, already formatted. */
  value: string | null;
  change: Readonly<{ text: string; dir: "up" | "down" | "flat" }> | null;
  /** The whole card read out ("Snowball, SNOW, market cap $52.1K, +8.1%"). */
  label: string;
}>;

export type HotCoinsProps = Readonly<{
  coins: readonly HotCoinCard[];
  /** A card with an `href` was opened: remember it and close, as a result row does. The link navigates on its own. */
  onOpen?: (coin: HotCoinCard, event: MouseEvent<HTMLAnchorElement>) => void;
  /** A card without an `href` was pressed: the picker takes the coin. */
  onChoose?: (coin: HotCoinCard) => void;
  /** The strip's heading and accessible name. */
  title?: string;
}>;

/**
 * What is moving right now, across the top of Search and the swap picker: a row of cards a
 * trader can read at a glance — artwork, name over its ticker, the coin's line, then its
 * market cap and move. Each card opens the coin. The strip scrolls sideways and snaps; it
 * sits outside the results listbox, so the arrow keys still walk the results.
 */
export function HotCoins({ coins, onOpen, onChoose, title = "Hot" }: HotCoinsProps) {
  if (coins.length === 0) return null;
  return (
    <section aria-label={`${title} coins`} className={styles.strip}>
      <h3 className={styles.heading}>{title}</h3>
      <div className={styles.rail}>
        {coins.map((coin) => (
          <Card coin={coin} key={coin.key} onChoose={onChoose} onOpen={onOpen}>
            <span className={styles.identity}>
              <Tile className={styles.mark} decorative src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.toneKey ?? coin.key} />
              <span className={styles.names}>
                <b className={styles.name}>{coin.name}</b>
                <span className={styles.ticker}>${coin.symbol}</span>
              </span>
            </span>
            <span className={styles.plot}>
              {hasSpark(coin.spark) ? <Sparkline form="card-body" trend={coin.sparkTrend} values={coin.spark} /> : null}
            </span>
            <span className={styles.figures}>
              <span className={`num ${styles.value}`}>{coin.value ?? ""}</span>
              {coin.change ? <Delta dir={coin.change.dir} text={coin.change.text} /> : null}
            </span>
          </Card>
        ))}
      </div>
    </section>
  );
}

/** The card itself: a link where it opens a coin, a button where a picker takes it. */
function Card({ coin, onOpen, onChoose, children }: Readonly<{
  coin: HotCoinCard;
  onOpen?: HotCoinsProps["onOpen"];
  onChoose?: HotCoinsProps["onChoose"];
  children: ReactNode;
}>) {
  const href = coin.href;
  return href === undefined
    ? <Button aria-label={coin.label} className={styles.card} onClick={() => onChoose?.(coin)}>{children}</Button>
    : <Link aria-label={coin.label} className={styles.card} href={href} onClick={(event) => onOpen?.(coin, event)}>{children}</Link>;
}
