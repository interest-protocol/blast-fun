import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { currentDexDay } from "./market-refresh.ts";

/** `coin` as a page's figures and Checks may use it now: its day of DEX trades goes once it is a day old, also while no newer answer comes. */
export function useCurrentDexDay(coin: HomeCoin | null): HomeCoin | null {
  const now = useChartClock(60_000, coin?.dex_swaps !== undefined);
  return coin && currentDexDay(coin, now);
}
