import type { SparkTrend } from "../../kit/sparkline-data.ts";
import type { CoinActivityView } from "./CoinActivity.tsx";
import type { QuickSellControl } from "./portfolio/PortfolioSell.tsx";

/*
 * The picture card's rules for what to show, shared by the phone and desktop grids: each one
 * shows nothing for nothing.
 */

/** A volume read above zero: "$0" and a missing read are both empty. */
export function hasVolume(volume: CoinActivityView["volume"] | undefined): boolean {
  return Boolean(volume?.text && /[1-9]/.test(volume.text));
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
