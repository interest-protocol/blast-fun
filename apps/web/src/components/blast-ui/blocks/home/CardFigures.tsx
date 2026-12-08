"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { Delta, RollText } from "../../kit/Delta.tsx";
import { NoFigure } from "../../kit/Figures.tsx";
import { LiveRollText } from "../../kit/LiveRollText.tsx";
import type { SparkTrend } from "../../kit/sparkline-data.ts";
import { bondingPercent, ringColor } from "../../kit/Tile.tsx";
import { CoinActivity, hasVolume, type CoinActivityView } from "./CoinActivity.tsx";
import { HolderChange, HolderIcon } from "./HolderCount.tsx";
import { holdersText, type RecentHolderChange } from "./holder-count-text.ts";
import type { QuickSellControl } from "./portfolio/PortfolioSell.tsx";
import styles from "./CardFigures.module.css";

/**
 * The picture card's shared pieces, drawn the same on the phone and desktop grids: the bonding
 * bar under the picture, the `SYMBOL · holders · age` line, the market cap headline with its
 * change, and the volume line. Each piece shows nothing for nothing: no zero holders, no flat or
 * missing change, no empty volume.
 */

/** "24 hours" → "24h", "5 minutes" → "5m": the change's window beside its figure. */
export function shortPeriod(period: string | undefined): string {
  return (period ?? "24 hours").replace(/ minutes?$/, "m").replace(/ hours?$/, "h").replace(/ days?$/, "d");
}

/** A change worth showing: known and not flat. */
export function shownChange<T extends Readonly<{ dir: "up" | "down" | "flat" }>>(change: T | null): T | null {
  return change && change.dir !== "flat" ? change : null;
}

/** The price line's colour: the change shown beside it leads; with none, the line decides. */
export function changeTrend(change: Readonly<{ dir: "up" | "down" | "flat" }> | null): SparkTrend | undefined {
  const moved = shownChange(change);
  return moved ? (moved.dir === "down" ? "down" : "up") : undefined;
}

/** A volume worth saying: read, and above zero. */
export function shownVolume(activity: CoinActivityView | undefined): CoinActivityView["volume"] | null {
  return activity && hasVolume(activity.volume) ? activity.volume : null;
}

/** The activity under the headline: every figure the coin has, with an empty volume left out. */
export function CardActivity({ activity }: Readonly<{ activity?: CoinActivityView }>) {
  return <span className={styles.activity}><CoinActivity activity={activity} hideEmpty /></span>;
}

/**
 * Sell shows to holders only: a wallet that holds the coin, or a sale under way. A holder whose
 * Sell cannot run right now (trading paused, the payout is this coin) keeps it, disabled with its
 * reason. Without `held`, a ready control counts as held.
 */
export function holderSell(control: QuickSellControl | undefined): QuickSellControl | undefined {
  if (!control) return undefined;
  const held = control.held ?? !control.disabled;
  return held || control.busy ? control : undefined;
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
 * `SYMBOL · 👥 1.2K +3 5m · 3h · @creator`: the gray line under the name. The holder count is
 * bold ink so it stands out (Jose, 2026-12-08); zero or unknown holders drop out. `end` takes the
 * desktop card's links.
 */
export function CardSub({ symbol, holders, holderChange, age, creator, end }: Readonly<{
  symbol: string;
  holders?: number | null;
  holderChange?: RecentHolderChange;
  age: string | null;
  creator?: ReactNode;
  end?: ReactNode;
}>) {
  const counted = holders != null && holders > 0 ? holders : null;
  return (
    // Each part is hidden from assistive tech on its own (the card's label says them), except the
    // holder change, which speaks its own sentence.
    <span className={styles.sub}>
      <span className={styles.parts}>
        <span aria-hidden="true" className={styles.symbol}>{symbol}</span>
        {counted === null ? null : (
          <span className={clsx("num", styles.holders)} data-holder-count={counted}>
            <HolderIcon />
            <b aria-hidden="true"><LiveRollText text={holdersText(counted)} /></b>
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

type Change = Readonly<{ text: string; dir: "up" | "down" | "flat" }>;

/**
 * The headline: the live market cap in ink (a size, not a gain), and on the right the green or
 * red change with its window. A missing or flat change is left out; a missing market cap keeps its
 * explained dash only beside a change, so a fresh launch shows no headline at all.
 */
export function CardHeadline({ marketCap, change, period, before, tick, missing, explain = false, className }: Readonly<{
  marketCap: string | null;
  change: Change | null;
  period: string | undefined;
  before: Readonly<{ marketCap?: string; change?: string }>;
  tick: number;
  /** The explained dash for a coin with no market cap read yet. */
  missing: Readonly<{ note: string }>;
  /** The dash opens its reason on a press: only where the headline sits outside the card's link. */
  explain?: boolean;
  className?: string;
}>) {
  const moved = shownChange(change);
  // A coin with no market cap read and no move yet (a fresh launch) has no headline: no dash.
  if (!marketCap && !moved) return null;
  return (
    <span className={clsx("num", styles.headline, className)}>
      {marketCap
        ? <b aria-hidden="true" className={styles.marketCap}><RollText before={before.marketCap} text={marketCap} tick={tick} /></b>
        : <NoFigure explain={explain} {...missing} />}
      {moved ? (
        <span aria-hidden="true" className={styles.change}>
          <Delta before={before.change} digits dir={moved.dir} text={moved.text} tick={tick} />
          <span className={styles.window}>{shortPeriod(period)}</span>
        </span>
      ) : null}
    </span>
  );
}
