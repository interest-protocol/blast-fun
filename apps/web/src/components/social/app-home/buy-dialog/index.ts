/*
 * The desktop buy dialog is the Swap dialog opened on a coin: the coin on the get side, its live
 * price and change under the title (`Buy STONE`), the amount and the "at least" line, the count with
 * Undo, signing and Bought. The board draws it as `openSwap(row)`.
 */
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";

import type { useSwap } from "../swap/SwapHost.tsx";

/** Opens the buy dialog for `coin` (signed out: sign-in). Pass the screen's live trending figures to `SwapHost` for its price line. */
export function openBuy(swap: Pick<ReturnType<typeof useSwap>, "open">, coin: SocialTradeCoin): void {
  swap.open({ to: coin });
}
