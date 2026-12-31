import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { throughViews } from "@blast/core/modules/database/modules.ts";
import { fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { ThesisCard } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { coinLabel } from "@blast/core/modules/social/contracts/financial-wire.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { trackedPoolPrice } from "@blast/server/modules/social/home/coins.ts";
import { fdvOf, outstandingSaleTokensSql, supplyOf } from "@blast/server/modules/social/home/fdv.ts";
import type { HoldersReadContext } from "@blast/server/modules/social/home/holders.ts";
import { observedHomePrice } from "@blast/server/modules/social/home/pool-liquidity.ts";
import { homeExactCoinSources } from "@blast/server/modules/social/home/sources.ts";
import { optionalSource } from "@blast/server/modules/social/optional-source.ts";

export type ThesisCoin = ThesisCard["coin"];

type ThesisCoinRow = Readonly<{
  coin_type: string; presale_id: string | null; symbol: string; name: string; icon_url: string | null; decimals: number;
  tracked_pool_only: boolean; price_usd: string | null; price_as_of_ms: string | null; supply: string | null; total_supply: string | null; escrowed: string | null;
  venue: string; pool_id: string | null; quote_type: string; quote_symbol: string; quote_decimals: number;
}>;

/** A listed coin as a card shows it, and what its candles need: whether Blast launched it, the pool it trades in, its quote and the coins in circulation. */
export type ListedCoinMarket = Readonly<{ card: ThesisCoin; launched: boolean; circulating: string | null; venue: string; poolId: string | null; quote: Readonly<{ coinType: string; symbol: string; decimals: number }> }>;

/** $1 coin types: the ones with a market (`readListedCoinRow`'s rule), with what a card shows of each. */
export const thesisCoinsSql = fromCatalog(() => throughViews(`SELECT c.sale_token AS coin_type, c.presale_id, c.sale_symbol AS symbol, c.sale_name AS name,
    c.sale_icon_url AS icon_url, c.sale_decimals::int AS decimals, c.tracked_pool_only,
    c.venue, c.pool_id, c.quote_type, c.quote_symbol, c.quote_decimals::int AS quote_decimals,
    trim_scale(pr.usd_price)::text AS price_usd, pr.as_of_ms::text AS price_as_of_ms,
    cs.supply::text AS supply, ps.total_supply::text AS total_supply, escrow.escrowed
  FROM ${homeExactCoinSources()} c
  LEFT JOIN ${displayPriceOf("c.sale_token")} pr ON TRUE
  LEFT JOIN chain_read_v1.coins cs ON c.presale_id IS NULL AND cs.coin_type = c.sale_token
  LEFT JOIN chain_read_v1.presale_coin_supply ps ON c.presale_id IS NOT NULL AND ps.coin_type = c.sale_token
  LEFT JOIN LATERAL (${outstandingSaleTokensSql("c.presale_id")}) escrow ON c.presale_id IS NOT NULL
  WHERE c.source_id = ANY(ARRAY(SELECT asked FROM unnest($1::text[]) asked
      UNION SELECT p.presale_id FROM chain_read_v1.presales p WHERE p.sale_token = ANY($1::text[])))
    AND c.sale_token = ANY($1::text[]) AND c.lifecycle = 'migrated'`));

/**
 * The coins' names and figures now, as Home shows them: the last observed price, and the market cap over the
 * coins in circulation. A coin only known by its pool takes both from the shared cached pool read.
 */
export async function readThesisCoins(...read: Parameters<typeof readListedCoinMarkets>): Promise<ReadonlyMap<string, ThesisCoin>> {
  return new Map([...await readListedCoinMarkets(...read)].map(([coinType, { card }]) => [coinType, card]));
}

/** The same coins with where they trade. */
export async function readListedCoinMarkets(
  db: ReadableDatabase,
  coinTypes: readonly string[],
  context: Readonly<{ nowMs: number }> & Pick<HoldersReadContext, "trackedPoolMarket">,
): Promise<ReadonlyMap<string, ListedCoinMarket>> {
  const asked = [...new Set(coinTypes)];
  if (asked.length === 0) return new Map();
  const { rows } = await db.read<ThesisCoinRow>(thesisCoinsSql(), [asked]);
  const markets = context.trackedPoolMarket && rows.some((row) => row.tracked_pool_only)
    ? await optionalSource("tracked_pool_market", context.trackedPoolMarket, {})
    : {};
  return new Map(rows.map((row) => {
    const market = row.tracked_pool_only ? markets[row.coin_type] : undefined;
    const price = trackedPoolPrice(row.coin_type, market)?.priceUsd ?? observedHomePrice(row.price_usd, row.price_as_of_ms, context.nowMs)?.price ?? null;
    const supply = row.presale_id === null
      ? row.supply ?? market?.circulatingSupplyAtoms ?? null
      : supplyOf(row.total_supply, row.escrowed)?.circulating ?? null;
    const card = {
      coin_type: row.coin_type,
      presale_id: row.presale_id,
      ...coinLabel({ coinType: row.coin_type, symbol: row.symbol, name: row.name }),
      icon_url: row.icon_url || null,
      decimals: row.decimals,
      price_usd: price,
      market_cap_usd: fdvOf(price, supply, row.decimals),
    };
    return [row.coin_type, { card, launched: row.presale_id === null && !row.tracked_pool_only, circulating: supply, venue: row.venue, poolId: row.pool_id, quote: { coinType: row.quote_type, symbol: row.quote_symbol, decimals: row.quote_decimals } }];
  }));
}
