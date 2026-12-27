import type { QueryClient } from "@tanstack/react-query";

import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { PoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { marketClock, newerThan, type MarketPage } from "#web/components/social/coin-home/market-batch.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

/** A graduated sale's pool, and what its chart needs to open on it. The sale's pool and launch never change. */
export type SalePool = Readonly<{ presaleId: string; coinType: string; poolKey: string; launchedMs: number; symbol: string; decimals: number; quote: PoolQuote; supply: string | null }>;

/** The pool a public row names for a graduated sale. A curve coin's candles come with its page, so it has none here. */
export function salePoolOf(row: HomeCoin | undefined): SalePool | null {
  if (row?.lifecycle !== "migrated" || !row.presale_id || !row.launched_ms) return null;
  // The lanes name the pool; Trending and a coin's own read name it with its liquidity.
  const poolKey = row.pool_key ?? row.pool_liquidity?.pool_key;
  if (!poolKey || !MIGRATOR_POOL_KEY.test(poolKey)) return null;
  const { type, symbol, decimals } = row.quote;
  return {
    presaleId: row.presale_id, coinType: row.coin_type, poolKey, launchedMs: row.launched_ms, symbol: row.symbol, decimals: row.decimals,
    quote: { coinType: type, symbol, decimals }, supply: row.live_inputs?.circulating_supply ?? null,
  };
}

const rowsOf = (page: MarketPage | AppHome): readonly HomeCoin[] => "columns" in page
  ? [...Object.values(page.columns).flat(), ...page.promoted ?? []] as HomeCoin[] : page.coins;

const PUBLIC_ROWS = [queryKeys.appHomeLists, queryKeys.home.discoveries, queryKeys.home.coinLists];

/** Changes whenever one of the reads `heldSalePool` looks in is answered, for a frame that must look again. */
export const publicRowsAnswered = (client: QueryClient): number => PUBLIC_ROWS
  .flatMap((queryKey) => client.getQueryCache().findAll({ queryKey })).reduce((sum, query) => sum + query.state.dataUpdateCount, 0);

/**
 * The sale's pool from the public lists and coin reads the tab holds, however the coin was reached, with the supply the
 * newest of them names. This reads nothing.
 */
export function heldSalePool(client: QueryClient, coinType: string): SalePool | null {
  const key = coinKey(coinType);
  const rows = PUBLIC_ROWS
    .flatMap((queryKey) => client.getQueriesData<MarketPage | AppHome>({ queryKey }))
    .flatMap(([, page]) => page?.as_of ? rowsOf(page)
      .filter((row) => row.presale_id && coinKey(row.coin_type) === key)
      .map((row) => ({ row, at: marketClock(page, row.presale_id!).as_of })) : [])
    .sort((a, b) => Number(newerThan(b.at, a.at)) - Number(newerThan(a.at, b.at)));
  const pool = rows.map(({ row }) => salePoolOf(row)).find((named) => named !== null);
  return pool ? { ...pool, supply: rows.find(({ row }) => row.live_inputs?.circulating_supply)?.row.live_inputs?.circulating_supply ?? null } : null;
}
