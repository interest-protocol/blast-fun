import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { defaultMarketDataDependencies } from "@blast/core/modules/read-routing/blast-infra.ts";
import { readTrackedPoolMarket } from "@blast/server/modules/launchpad-market/legacy-fdv.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { readListedCoinMarkets, type ListedCoinMarket } from "../coin-theses/coins.ts";
import { socialFeedDatabase } from "../feed/runtime.ts";
import { sharedSocialRouteKit } from "../route-kit/shared-runtime.ts";
import { createPriceAlertRoutes } from "./route.ts";

const COIN_SHARED_MS = 10_000;

/** Coins one request looks up at a time. */
const COINS_AT_ONCE = 6;

/** Each coin is its own shared read, so accounts that watch the same coin share it whatever else they watch. */
const coinOf = (coinType: string) => publicReadCache("market")(`price-alerts.coin:${coinType}`, async () =>
  (await readListedCoinMarkets(socialFeedDatabase(), [coinType], { nowMs: Date.now(), trackedPoolMarket: readTrackedPoolMarket })).get(coinType) ?? null, COIN_SHARED_MS);

async function coinsOf(coinTypes: readonly string[]): Promise<ReadonlyMap<string, ListedCoinMarket>> {
  const coins = new Map<string, ListedCoinMarket>();
  for (let index = 0; index < coinTypes.length; index += COINS_AT_ONCE) {
    for (const coin of await Promise.all(coinTypes.slice(index, index + COINS_AT_ONCE).map(coinOf))) if (coin) coins.set(coin.card.coin_type, coin);
  }
  return coins;
}

export function priceAlertRoutes(): ReturnType<typeof createPriceAlertRoutes> {
  return processSingleton("social.price-alert-routes", () => createPriceAlertRoutes({
    kit: sharedSocialRouteKit(),
    database: () => autocommitReader(primaryPool(), "social", { label: "social.price_alerts" }),
    coinsOf,
    history: { database: socialFeedDatabase, market: defaultMarketDataDependencies, shared: publicReadCache("market") },
  }));
}
