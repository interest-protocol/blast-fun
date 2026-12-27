import { createContext } from "react";

import type { WalletCoinView } from "../coins/coin-model.ts";

/** A coin the wallet has money in. `usd` is what it holds of it; `orders` counts the orders on it. */
export type OwnCoin = Readonly<{ type: string; symbol: string; name: string | null; icon: string | null; usd: number | null; held: boolean; orders: number; /** One whole coin in dollars. */ price: number | null }>;

export type CoinSwitch = Readonly<{
  own: readonly OwnCoin[];
  current: string | null;
  hidden: boolean;
  /** `view` where the list already names the coin in full. */
  onPick: (type: string, view: WalletCoinView | null) => void;
  /** The list under the name is open. The page keeps it: the header is drawn again once the coin's market is read. */
  listed: boolean;
  onListed: (open: boolean) => void;
  /** A phone shows the list in the sheet that is open already. */
  onOpen: (() => void) | null;
  held: boolean;
}>;
export const CoinSwitchContext = createContext<CoinSwitch | null>(null);
