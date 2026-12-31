"use client";

import clsx from "clsx";

import { shortPeriod } from "#web/lib/home-window.ts";
import { Delta, RollText } from "../../kit/Delta.tsx";
import { CautionMark } from "../../kit/Tag.tsx";
import { NoFigure } from "../../kit/Figures.tsx";
import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { bondingPercent, ringColor } from "../../kit/Tile.tsx";
import type { Standouts, TradePop } from "./desktop/coin.ts";
import type { SaleRaise } from "./sale-raise.ts";
import { TradeRise } from "./TradeRise.tsx";
import standoutStyles from "./Standout.module.css";
import styles from "./CardFigures.module.css";

/**
 * The picture card's shared pieces, drawn the same on the phone and desktop grids: the bonding bar under the picture and
 * the market cap headline with its change. Market cap and change are required, so a confirmed zero shows and a missing
 * read keeps its explained dash.
 */

/** The thin bar under a bonding coin's picture: the pink heat ramp, gold from 90%. */
export function CardBonding({ progress }: Readonly<{ progress: number }>) {
  const percent = bondingPercent(progress);
  const ring = ringColor(progress);
  return (
    <span aria-hidden="true" className={clsx(styles.bonding, ring.className)} data-gold={percent >= 90 || undefined} data-ring={ring["data-ring"]}>
      <progress className={styles.track} max={100} value={percent} />
      <span className="num">{percent}%</span>
    </span>
  );
}

/** The coin's name over its picture's foot, when another coin in the list has the same ticker: the ticker alone would not say which this is. */
export function CardName({ coin, className }: Readonly<{ coin: Readonly<{ name: string; standout?: Standouts | undefined }>; className?: string }>) {
  return coin.standout?.sharesTicker ? <span aria-hidden="true" className={clsx(styles.name, className)} dir="auto">{coin.name}</span> : null;
}

/** A presale's headline: the raise in the market cap's place and its target in the change's. */
export function SaleHeadline({ presale, pop }: Readonly<{ presale: SaleRaise; pop?: TradePop | null }>) {
  return (
    <span aria-hidden="true" className={clsx("num", styles.headline)}>
      <b className={styles.marketCap}><LiveRollText text={presale.raised} /></b>
      <span className={styles.target}>of {presale.target}</span>
      <TradeRise over pop={pop} />
    </span>
  );
}

type Change = Readonly<{ text: string; dir: "up" | "down" | "flat" }>;

/**
 * The headline: the live market cap in ink (a size, not a gain), and on the right the green or
 * red change with its window (a confirmed 0.0% shows, neutral). Both are required comparison
 * figures: a missing read keeps its place with its explained dash. A figure at the top of its Home
 * list (`standout`) is bold; a change only when it is up.
 */
export function CardHeadline({ marketCap, thinCap, change, period, before, tick, missing, missingChange, explain = false, className, standout, pop }: Readonly<{
  marketCap: string | null;
  /** Why the market cap is marked: almost no money is behind it. */
  thinCap?: string;
  change: Change | null;
  /** What the change covers; null for a gain, which has no window. */
  period: string | undefined | null;
  before: Readonly<{ marketCap?: string; change?: string }>;
  tick: number;
  /** The explained dash for a coin with no market cap read yet. */
  missing: Readonly<{ note: string }>;
  /** The explained dash (or "New") for a change with no reading; null leaves its place empty. */
  missingChange: Readonly<{ text?: string; note: string }> | null;
  /** The dash opens its reason on a press: only where the headline sits outside the card's link. */
  explain?: boolean;
  className?: string;
  standout?: Standouts;
  pop?: TradePop | null;
}>) {
  return (
    <span className={clsx("num", styles.headline, className)}>
      {marketCap
        ? <b aria-hidden="true" className={clsx(styles.marketCap, standout?.marketCap && styles.emphasis)}><RollText before={before.marketCap} text={marketCap} tick={tick} />{thinCap ? <CautionMark inline say={thinCap} /> : null}</b>
        : <NoFigure className={styles.missing} explain={explain} {...missing} />}
      {change ? (
        <span aria-hidden="true" className={styles.change}>
          <Delta
            before={before.change}
            className={clsx(standout?.change && change.dir === "up" && standoutStyles.emphasis)}
            digits
            dir={change.dir}
            text={change.text}
            tick={tick}
          />
          {period === null ? null : <span className={styles.window}>{shortPeriod(period)}</span>}
        </span>
      ) : missingChange && <NoFigure className={clsx(styles.missing, styles.change)} explain={explain} {...missingChange} />}
      <TradeRise over pop={pop} />
    </span>
  );
}
