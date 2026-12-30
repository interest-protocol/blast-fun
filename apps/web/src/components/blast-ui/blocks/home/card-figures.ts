import type { SparkTrend } from "../../kit/sparkline-data.ts";
import type { CoinActivityView } from "./CoinActivity.tsx";
import type { QuickSellControl } from "./portfolio/PortfolioSell.tsx";

/*
 * The picture card's rules for what to show, shared by the phone and desktop grids: an empty
 * figure drops out.
 */

/** A volume read above zero: "$0" and a missing read are both empty. */
export function hasVolume(volume: CoinActivityView["volume"] | undefined): boolean {
  return Boolean(volume?.text && /[1-9]/.test(volume.text));
}

export const LAST_TRADE_WORDS = { buy: { word: "Buy", label: "Last buy" }, sell: { word: "Sell", label: "Last sell" }, unknown: { word: "Traded", label: "Last trade" } } as const;

/** The word over a card's last trade, which then needs no side of its own: `Last buy`. */
export const lastTradeLabel = (trade: NonNullable<CoinActivityView["lastTrade"]>) => LAST_TRADE_WORDS[trade.side ?? "unknown"].label;

/** The price line's colour: a move shown beside it leads; with none or a flat one, the line decides. */
export function changeTrend(change: Readonly<{ dir: "up" | "down" | "flat" }> | null): SparkTrend | undefined {
  return change && change.dir !== "flat" ? (change.dir === "down" ? "down" : "up") : undefined;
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
