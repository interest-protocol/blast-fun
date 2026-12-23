/*
 * Buy mode on Home, as the coins and the press controller share it: the left button buys and the right
 * one sells, on the whole coin. `BuyMode.tsx` draws it; `social/app-home/buy-mode` listens and sends.
 */

/** What one mouse button does on a coin. */
export type BuyModeSide = Readonly<{
  /** What each step of the hold sends, smallest first, in the words the coin shows: "Buy 2 SUI". */
  steps: readonly string[];
  /** How many of the steps the wallet covers; null while its balance is not read. */
  covered: number | null;
  /** Why a press sends nothing now, in the coin's words. */
  blocked?: string;
  send: (step: number) => void;
}>;

export type BuyModeCoin = Readonly<{ key: string; symbol: string; buy: BuyModeSide; sell: BuyModeSide }>;

/** What the coin shows over itself: the trade under the finger, a short note, or nothing. */
export type BuyModeView =
  | Readonly<{ side: "buy" | "sell"; text: string; step: number; steps: number; sent?: boolean }>
  | Readonly<{ note: string }>
  | null;

/** One coin on screen: its trades as they are now, and its face. */
export type BuyModeFaceHandle = Readonly<{ coin: () => BuyModeCoin; show: (view: BuyModeView) => void }>;

/** Marks the element that takes the press for a whole coin. */
export const BUY_MODE_FACE = "data-buy-mode-face";
