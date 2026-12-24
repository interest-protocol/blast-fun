import clsx from "clsx";
import type { ReactNode } from "react";

import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import styles from "./StripLine.module.css";

/** A long symbol takes the smaller text, and the longest the tightest lines too, so the message keeps the strip's one height. */
function symbolSize(symbol: string): "long" | "longest" | undefined {
  if (symbol.length > 18) return "longest";
  return symbol.length > 12 ? "long" : undefined;
}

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
    <span aria-hidden="true" className={clsx("tk-in", leaving && "tk-out", roll && `tk-${roll}`, styles.line, className)} data-symbol={symbolSize(coin.symbol)} {...data}>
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
