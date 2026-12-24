import { replaceEqualDeep } from "@tanstack/react-query";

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
