import type { HotCoinCard } from "./HotCoins.tsx";

/** On a phone the cards are rows. Above other groups five of them leave those groups in the first screen. */
const HOT_ROWS_ABOVE_GROUPS = 5;

/** The cards Search and the swap picker show, and so the ones the arrow keys walk. `alone`: no other group stands under them, or is on its way. */
export function shownHotCoins(hot: readonly HotCoinCard[], { phone, alone }: Readonly<{ phone: boolean; alone: boolean }>): readonly HotCoinCard[] {
  return phone && !alone ? hot.slice(0, HOT_ROWS_ABOVE_GROUPS) : hot;
}
