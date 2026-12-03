import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

import { encodeTradeAction } from "../coins/swap-model";
import { homeAnalytics } from "./home-analytics";
import { homeCoinHref, homeCoinKey, tradeCoinOf, type HomeBuyRoute } from "./home-model";

/** Buying a coin opens the shell's transaction dialog with the coin chosen (nothing executes); with the page as a fallback. */
export function useStartBuy(coin: HomeCoin, route: HomeBuyRoute): () => void {
  const run = useShellActions();
  return () => {
    homeAnalytics.trade(homeCoinKey(coin), "buy");
    if (!run("openTrade", encodeTradeAction({ side: "buy", coin: tradeCoinOf(coin, route) }))) {
      window.location.assign(homeCoinHref(coin) ?? coinPagePath(coin.coin_type));
    }
  };
}
