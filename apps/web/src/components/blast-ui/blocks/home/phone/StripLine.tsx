import clsx from "clsx";
import type { ReactNode } from "react";

import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import styles from "./StripLine.module.css";

/** A symbol past this length can take two lines of its own on the narrowest phone: it gets the text of which three lines fit. */
const LONG_SYMBOL = 10;

/**
 * One message on the phone's strip, a trade or a market event: the coin's picture, what happened (`before` the
 * symbol and `after` it), and at the right end how much, or the event's mark.
 */
export function StripLine({ coin, before, after, end, roll, leaving = false, className, ...data }: Readonly<{
  coin: Readonly<{ symbol: string; logo: string | null; tone?: TileTone; toneKey?: string }>;
  before?: ReactNode;
  after?: ReactNode;
  end: ReactNode;
  /** Which of the two roll-in animations plays (they alternate so each message replays it); null for none. */
  roll: "a" | "b" | null;
  /** The line rolling out under the next one. */
  leaving?: boolean;
  className?: string;
  "data-hint"?: string;
  "data-sale"?: true;
}>) {
  return (
    <span aria-hidden="true" className={clsx("tk-in", leaving && "tk-out", roll && `tk-${roll}`, styles.line, className)} data-long-symbol={coin.symbol.length > LONG_SYMBOL || undefined} {...data}>
      <Tile className={styles.picture} size="xs" src={coin.logo} symbol={coin.symbol} tone={coin.tone} toneKey={coin.toneKey} />
      <span className={styles.words}>
        {before}
        <b className={clsx("ticker", styles.symbol)} dir="auto">{coin.symbol}</b>
        {after}
      </span>
      <span className={styles.end}>{end}</span>
    </span>
  );
}
