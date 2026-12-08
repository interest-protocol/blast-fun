"use client";

import clsx from "clsx";

import { Delta, RollText } from "../../kit/Delta.tsx";
import { NoFigure } from "../../kit/Figures.tsx";
import { LiveRollText } from "../../kit/LiveRollText.tsx";
import type { SparkTrend } from "../../kit/sparkline-data.ts";
import { bondingPercent, ringColor } from "../../kit/Tile.tsx";
import type { CoinActivityView } from "./CoinActivity.tsx";
import { HolderIcon } from "./HolderCount.tsx";
import { holdersText } from "./holder-count-text.ts";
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

/** A volume worth showing: read, and above zero ("$0" and a missing read both hide the line). */
export function shownVolume(activity: CoinActivityView | undefined): CoinActivityView["volume"] | null {
  const volume = activity?.volume;
  return volume?.text && /[1-9]/.test(volume.text) ? volume : null;
}

/** Sell shows to holders only: a control that is ready, or one whose sale is under way. */
export function holderSell(control: QuickSellControl | undefined): QuickSellControl | undefined {
  return control && (!control.disabled || control.busy) ? control : undefined;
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

/** `SYMBOL · 1.2K holders · 3h`: the muted line under the name. Zero or unknown holders drop out. */
export function CardSub({ symbol, holders, age, className }: Readonly<{ symbol: string; holders?: number | null; age: string | null; className?: string }>) {
  const counted = holders != null && holders > 0 ? holders : null;
  return (
    <span aria-hidden="true" className={clsx(styles.sub, className)}>
      <span className={styles.symbol}>{symbol}</span>
      {counted === null ? null : (
        <span className={clsx("num", styles.holders)} data-holder-count={counted}>
          <HolderIcon />
          <LiveRollText text={holdersText(counted)} />
        </span>
      )}
      {age ? <span className="num">{age}</span> : null}
    </span>
  );
}

type Change = Readonly<{ text: string; dir: "up" | "down" | "flat" }>;

/**
 * The headline: the live market cap in ink (a size, not a gain), and on the right the green or
 * red change with its window. A missing market cap keeps its explained dash; a missing or flat
 * change is left out.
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

/** `Vol 24h $12K`, only when the window saw trades. */
export function CardVolume({ activity }: Readonly<{ activity?: CoinActivityView }>) {
  const volume = shownVolume(activity);
  if (!volume?.text) return null;
  return (
    <span aria-hidden="true" className={clsx("num", styles.volume)} title={volume.label}>
      Vol {volume.window} <LiveRollText key={volume.window} text={volume.text} />
    </span>
  );
}
