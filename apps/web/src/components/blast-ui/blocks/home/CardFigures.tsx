"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { Delta, RollText } from "../../kit/Delta.tsx";
import { NoFigure } from "../../kit/Figures.tsx";
import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { bondingPercent, ringColor } from "../../kit/Tile.tsx";
import { CoinActivity, type CoinActivityView, type FirstBuyPress } from "./CoinActivity.tsx";
import { HolderChange, HolderIcon } from "./HolderCount.tsx";
import { holdersText, type RecentHolderChange } from "./holder-count-text.ts";
import type { Standouts } from "./desktop/coin.ts";
import type { SaleRaise } from "./sale-raise.ts";
import standoutStyles from "./Standout.module.css";
import styles from "./CardFigures.module.css";

/**
 * The picture card's shared pieces, drawn the same on the phone and desktop grids: the bonding
 * bar under the picture, the `SYMBOL · holders · age` line, the market cap headline with its
 * change, and the volume line. Empty pieces drop out (no zero holders, no empty volume); market cap
 * and change are required, so a confirmed zero shows and a missing read keeps its explained dash.
 */

/** "24 hours" → "24h", "5 minutes" → "5m": the change's window beside its figure. */
function shortPeriod(period: string | undefined): string {
  return (period ?? "24 hours").replace(/ minutes?$/, "m").replace(/ hours?$/, "h").replace(/ days?$/, "d");
}

/**
 * The activity under the headline: every figure the coin has, with an empty volume left out. A
 * never-traded coin's line is its First buy, which buys on a press when `onFirstBuy` is given.
 * `counts={false}` leaves the trade counts to the card's TX stat.
 */
export function CardActivity({ activity, onFirstBuy, counts, firstBuyCue, notableVolume, className }: Readonly<{
  activity?: CoinActivityView;
  onFirstBuy?: FirstBuyPress;
  counts?: boolean;
  /** False where the card draws its `First buy` press elsewhere (the phone card's foot). */
  firstBuyCue?: boolean;
  /** The volume is at the top of its Home list: bold, as on the rows. */
  notableVolume?: boolean;
  className?: string;
}>) {
  return <span className={clsx(styles.activity, className)}><CoinActivity activity={activity} counts={counts} firstBuyCue={firstBuyCue} hideEmpty onFirstBuy={onFirstBuy} notableVolume={notableVolume} /></span>;
}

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

/**
 * `SYMBOL · 👥 1.2K +3 in 5m · 3h · @creator`: the gray line under the name. The holder count is
 * bold ink so it stands out (Jose, 2026-12-08); a zero or unknown count drops out, while a real
 * change (holders leaving down to zero) still shows. `end` takes the
 * desktop card's links. `notableHolders` marks a count at the top of its Home list (`laneStandouts`).
 */
export function CardSub({ symbol, holders, holderChange, age, creator, end, notableHolders = false }: Readonly<{
  /** Left out on a phone, where the name above is the card's one identifier. */
  symbol?: string;
  holders?: number | null;
  holderChange?: RecentHolderChange;
  age: string | null;
  creator?: ReactNode;
  end?: ReactNode;
  notableHolders?: boolean;
}>) {
  const counted = holders != null && holders > 0 ? holders : null;
  return (
    // Each part is hidden from assistive tech on its own (the card's label says them), except the
    // holder change, which speaks its own sentence.
    <span className={styles.sub}>
      <span className={styles.parts}>
        {symbol ? <span aria-hidden="true" className={styles.symbol}>{symbol}</span> : null}
        {counted === null && !holderChange ? null : (
          <span className={clsx("num", styles.holders)} data-holder-count={counted ?? undefined}>
            <HolderIcon />
            {counted === null ? null : <b aria-hidden="true" className={notableHolders ? standoutStyles.emphasis : undefined}><LiveRollText text={holdersText(counted)} /></b>}
            <HolderChange change={holderChange} />
          </span>
        )}
        {age ? <span aria-hidden="true" className="num">{age}</span> : null}
        {creator ? <span aria-hidden="true" className={styles.creator}>{creator}</span> : null}
      </span>
      {end}
    </span>
  );
}

/** A presale's headline: the raise in the market cap's place and its target in the change's. */
export function SaleHeadline({ presale }: Readonly<{ presale: SaleRaise }>) {
  return (
    <span aria-hidden="true" className={clsx("num", styles.headline)}>
      <b className={styles.marketCap}><LiveRollText text={presale.raised} /></b>
      <span className={styles.target}>of {presale.target}</span>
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
export function CardHeadline({ marketCap, change, period, before, tick, missing, missingChange, explain = false, className, standout }: Readonly<{
  marketCap: string | null;
  change: Change | null;
  period: string | undefined;
  before: Readonly<{ marketCap?: string; change?: string }>;
  tick: number;
  /** The explained dash for a coin with no market cap read yet. */
  missing: Readonly<{ note: string }>;
  /** The explained dash (or "New") for a change with no reading. */
  missingChange: Readonly<{ text?: string; note: string }>;
  /** The dash opens its reason on a press: only where the headline sits outside the card's link. */
  explain?: boolean;
  className?: string;
  standout?: Standouts;
}>) {
  return (
    <span className={clsx("num", styles.headline, className)}>
      {marketCap
        ? <b aria-hidden="true" className={clsx(styles.marketCap, standout?.marketCap && styles.emphasis)}><RollText before={before.marketCap} text={marketCap} tick={tick} /></b>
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
          <span className={styles.window}>{shortPeriod(period)}</span>
        </span>
      ) : <NoFigure className={clsx(styles.missing, styles.change)} explain={explain} {...missingChange} />}
    </span>
  );
}
