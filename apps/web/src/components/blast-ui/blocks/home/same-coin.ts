import { replaceEqualDeep } from "@tanstack/react-query";

import { readableUsdPrice } from "#web/lib/market-format.ts";

import type { DesktopCoin } from "./desktop/coin.ts";
import type { QuickSellControl } from "./portfolio/PortfolioSell.tsx";

type Sells = Readonly<{ quickSell?: QuickSellControl }>;

/** `onSell` is a new function on every update. It only carries its own row and what its control says, and it sells through the newest sale (`usePortfolio`). */
function compared<Props extends object>({ quickSell, ...props }: Props & Sells) {
  return { ...props, quickSell: quickSell && { ...quickSell, onSell: null } };
}

/**
 * Whether a coin on Home would draw and do the same, so a live update draws only the coins whose own numbers changed.
 * Every update makes new objects for every coin: data counts by value, a function by reference.
 */
export function sameCoin<Props extends object>(before: Props & Sells, after: Props & Sells): boolean {
  const known = compared(before);
  return replaceEqualDeep(known, compared(after)) === known;
}

/**
 * A coin by what it writes of its live price. One price message carries every graduated coin, most with only a newer
 * time or a move too small to write: that is no news to a row. The line ends at the live price, so its last point is out.
 */
export function writtenCoin(coin: DesktopCoin): DesktopCoin {
  return { ...coin, tick: 0, priceUsd: coin.priceUsd && readableUsdPrice(coin.priceUsd), spark: coin.spark?.slice(0, -1), change: coin.change && { ...coin.change, bps: 0 } as DesktopCoin["change"] };
}
