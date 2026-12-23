/*
 * Buy mode on Home, which traders read as "Blast mode". The coins and the press controller share this: the
 * left button buys and the right one sells, on the whole coin. `BuyMode.tsx` draws it; `social/app-home/buy-mode` listens and sends.
 */

/** What one mouse button does on a coin. */
export type BuyModeSide = Readonly<{
  /** What each step of the hold sends, smallest first, in the words the coin shows: "Buy 2 SUI". */
  steps: readonly string[];
  /** What a sale pays out in, shown beside the coin's name. */
  into?: string;
  /** How many of the steps the wallet covers. */
  covered: number;
  /** Why a press sends nothing now, in the coin's words. */
  blocked?: string;
  send: (step: number) => void;
}>;

export type BuyModeCoin = Readonly<{
  key: string;
  symbol: string;
  /** The coin's page: a link there is the coin itself, not a control of its own. */
  href: string;
  /** Everything else a trade stands on (wallet, coin to pay with, slippage). A press trades only while it stays the same. */
  terms: string;
  buy: BuyModeSide;
  sell: BuyModeSide;
}>;

/** What the coin shows over itself: the trade under the finger, a short note, or nothing. */
export type BuyModeView =
  | Readonly<{ side: "buy" | "sell"; text: string; into?: string; step: number; steps: number; sent?: boolean }>
  | Readonly<{ note: string }>
  | null;

/** One coin on screen: its trades as they are now, where it stands, and what it shows. */
export type BuyModeFaceHandle = Readonly<{
  coin: () => BuyModeCoin;
  /** Its place in the page, whatever is scrolled. */
  box: () => Readonly<{ left: number; top: number }>;
  show: (view: BuyModeView) => void;
}>;

/** The coin being pressed and what it shows, for the bar that says it aloud. */
export type BuyModeNews = Readonly<{ symbol: string; view: NonNullable<BuyModeView> }> | null;

/** Marks a whole coin that takes presses. */
export const BUY_MODE_COIN = "data-buy-mode-coin";
