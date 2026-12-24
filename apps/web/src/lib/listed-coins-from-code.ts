import { installCoinCatalog, type ListedCoinRow } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE, TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import { CORE_COINS, indexedPoolCoin, PREFERRED_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";

/**
 * This website is replaced by the one that gets its coins from the API. Until then its own list stands in for that
 * answer, so the shared code has one way to read a coin. This file and `core-coins.ts` go together with the old site.
 */

/** The first raise coins are 0 to 5 and test SUI is 6. `raiseIn` counts on from there. */
const TEST_SUI_RAISE = 6;

type CodeCoin = (typeof CORE_COINS)[number] & Readonly<{
  onChainName?: string; dev?: string; verifiedTeam?: boolean; verifiedCommunity?: boolean; trackingStartedAtMs?: number;
  raise?: number; raiseIn?: number; usdStable?: boolean;
}>;

function rowOf(coin: CodeCoin, position: number): ListedCoinRow {
  const pool = indexedPoolCoin(coin.coinType);
  const wallet = PREFERRED_COINS.findIndex((preferred) => preferred.coinType === coin.coinType);
  return {
    coin_type: coin.coinType,
    position,
    kind: coin.category === "Legacy" ? "blast_v1" : "ecosystem",
    category: coin.category,
    symbol: coin.symbol,
    name: coin.name,
    chain_name: coin.onChainName ?? null,
    decimals: coin.decimals,
    icon_url: coin.logoUrl,
    site_icon_url: null,
    metadata_id: null,
    dev: coin.dev ?? null,
    verified_team: coin.verifiedTeam ?? false,
    verified_community: coin.verifiedCommunity ?? false,
    post_quantum: null,
    raise_order: coin.raise ?? (coin.raiseIn === undefined ? null : TEST_SUI_RAISE + coin.raiseIn),
    wallet_order: wallet < 0 ? null : wallet,
    usd_stable: coin.usdStable ?? false,
    price_source: null,
    holders_tracked: true,
    tracking_started_at_ms: coin.trackingStartedAtMs ?? null,
    pools: (pool?.poolKeys ?? []).map((key, index) => ({ key, quote_type: pool!.quote.coinType, role: index === 0 ? "chart" as const : "tape" as const })),
  };
}

const listed = CORE_COINS.map(rowOf);

installCoinCatalog([...listed, ...TEST_SUI_COIN_TYPES.map((coin_type, index): ListedCoinRow => ({
  ...listed[0]!,
  coin_type,
  position: listed.length + index,
  kind: "test",
  category: null,
  symbol: coin_type === CREATE_TEST_SUI_QUOTE_TYPE ? "TEST_SUI" : "TSUI",
  name: "Test Sui",
  icon_url: null,
  raise_order: coin_type === CREATE_TEST_SUI_QUOTE_TYPE ? TEST_SUI_RAISE : null,
  wallet_order: null,
  pools: [],
}))]);
