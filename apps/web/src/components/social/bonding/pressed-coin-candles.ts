import type { QueryClient } from "@tanstack/react-query";

import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { DEFAULT_CHART_CONTROLS, saleOpeningControls, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import { savedPoolControls } from "#web/components/launchpad/chart/chart-preferences.ts";
import { chartedPoolKey } from "#web/components/launchpad/coin/coin-chart-options.ts";
import { coinMarketQuery } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import type { coinPageAnswer } from "#web/components/social/coin-home/home-client.ts";
import { warmQuoteUsd } from "#web/components/social/prices/use-quote-usd.ts";
import { warmPoolCandles } from "#web/components/social/coins/pool-candles.ts";
import { heldSalePool, salePoolOf, type SalePool } from "#web/components/social/coins/sale-pool.ts";

/** On a first visit the chart's newest trades choose between two sizes, so both reads start. */
function warmOpening(client: QueryClient, poolKey: string, initial: ChartControls) {
  const { controls, first } = savedPoolControls(poolKey, initial);
  warmPoolCandles(client, poolKey, controls, true);
  if (first) warmPoolCandles(client, poolKey, initial, true);
}

/** The chart waits for its dollar rate as much as for its candles, so both start. */
function warmSale(client: QueryClient, { poolKey, launchedMs, quote }: Pick<SalePool, "poolKey" | "launchedMs"> & Readonly<{ quote: Pick<SalePool["quote"], "coinType"> }>) {
  warmOpening(client, poolKey, saleOpeningControls(launchedMs, Date.now()));
  warmQuoteUsd(client, quote.coinType);
}

/**
 * The candles a pressed coin's pool chart opens on, and its dollar rate. A graduated sale's pool is in the list it was
 * pressed in. A link from elsewhere learns it from the coin's own read, or else from its market.
 */
export async function readPressedCandles(client: QueryClient, coinType: string, sale: Readonly<{ presaleId: string; row: ReturnType<typeof coinPageAnswer> }> | null): Promise<void> {
  if (!sale) {
    const pool = indexedPoolCoin(coinType);
    if (!pool) return;
    warmOpening(client, pool.poolKey, DEFAULT_CHART_CONTROLS);
    warmQuoteUsd(client, pool.quote.coinType);
    return;
  }
  const held = heldSalePool(client, coinType);
  if (held) warmSale(client, held);
  // The page asks for this market whatever the chart needs.
  const market = client.fetchQuery(coinMarketQuery(coinType)).catch(() => null);
  if (held) return;
  const row = (await sale.row)?.coins.find((coin) => coin.presale_id === sale.presaleId);
  const pool = salePoolOf(row);
  if (pool) return warmSale(client, pool);
  const answer = await market;
  const poolKey = chartedPoolKey(answer?.pool);
  if (answer && poolKey && row?.launched_ms) warmSale(client, { poolKey, launchedMs: row.launched_ms, quote: { coinType: answer.quote.type } });
}
