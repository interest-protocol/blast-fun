import type { QueryClient } from "@tanstack/react-query";

import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { DEFAULT_CHART_CONTROLS, saleOpeningControls } from "#web/components/launchpad/chart/chart-model.ts";
import { savedPoolControls } from "#web/components/launchpad/chart/chart-preferences.ts";
import { chartedPoolKey } from "#web/components/launchpad/coin/coin-chart-options.ts";
import { coinMarketQuery } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import type { coinPageAnswer } from "#web/components/social/coin-home/home-client.ts";
import { warmQuoteUsd } from "#web/components/social/prices/use-quote-usd.ts";
import { warmPoolCandles } from "#web/components/social/coins/pool-candles.ts";

/** The candles a pressed coin's pool chart opens on, and a listed coin's dollar rate. A sale's row names no pool, so its page's market read comes first. */
export async function readPressedCandles(client: QueryClient, coinType: string, sale: Readonly<{ presaleId: string; row: ReturnType<typeof coinPageAnswer> }> | null): Promise<void> {
  if (!sale) {
    const pool = indexedPoolCoin(coinType);
    if (!pool) return;
    warmPoolCandles(client, pool.poolKey, savedPoolControls(pool.poolKey, DEFAULT_CHART_CONTROLS).controls, true);
    warmQuoteUsd(client, pool.quote.coinType);
    return;
  }
  const [market, page] = await Promise.all([client.fetchQuery(coinMarketQuery(coinType)), sale.row]);
  const poolKey = chartedPoolKey(market.pool);
  const launchedMs = page?.coins.find((coin) => coin.presale_id === sale.presaleId)?.launched_ms;
  if (poolKey && launchedMs) warmPoolCandles(client, poolKey, savedPoolControls(poolKey, saleOpeningControls(launchedMs, Date.now())).controls, true);
}
