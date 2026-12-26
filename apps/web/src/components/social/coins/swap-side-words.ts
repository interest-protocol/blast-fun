/**
 * The words that name a trade's sides: which side the pay box is showing, and which side the flip
 * offers. Kept out of the form itself because they are plain functions over a pair and a focus,
 * and because a component file that exports them is a component file with a second job.
 */

import type { tradeAction } from "./swap-model.ts";

/**
 * Whether this screen is deciding about one coin, and so has a side to name.
 *
 * A meme coin in focus means buying or selling it, inline on its page or in the sheet a trader
 * opened from a row -- the sheet included, because that is exactly where someone is deciding. The
 * universal Swap board focuses a base asset instead, and SUI for USDC is neither a buy nor a sell:
 * it gets "Pay" and a bare flip, as it did before any of these words existed.
 */
export function sideInFocus(focus: string | null): boolean {
  return focus !== null && focus !== "sui" && focus !== "usdc";
}

/**
 * The flip's spoken name carries the word printed on it: "Flip to buy AUG" where the eye reads "Buy".
 * Flipping a buy leaves you selling what you were receiving, and flipping a sell leaves you buying
 * what you were paying with, which is why the two cases name opposite sides of the pair.
 */
export function flipLabel(flipWord: string | null | undefined, inSymbol: string, outSymbol: string): string {
  if (flipWord === "Sell") return `Flip to sell ${outSymbol}`;
  if (flipWord === "Buy") return `Flip to buy ${inSymbol}`;
  return `Flip: sell ${outSymbol} for ${inSymbol} instead`;
}

export function sideWords(action: ReturnType<typeof tradeAction> | null) {
  if (action === null) return { payLabel: "You pay", flipWord: null };
  if (action === "buy") return { payLabel: "You pay", flipWord: "Sell" };
  if (action === "sell") return { payLabel: "You sell", flipWord: "Buy" };
  return { payLabel: "You sell", flipWord: null };
}