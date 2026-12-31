import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import type { RedisCommands } from "@blast/core/lib/redis.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { defaultMarketDataDependencies } from "@blast/core/modules/read-routing/blast-infra.ts";
import { createLeasedJob } from "@blast/server/lib/leased-job.ts";
import { readCirculatingNow, readTrackedPoolMarket } from "@blast/server/modules/launchpad-market/legacy-fdv.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { readListedCoinMarkets, type ListedCoinMarket } from "../coin-theses/coins.ts";
import { socialFeedDatabase } from "../feed/runtime.ts";
import { optionalSource } from "../optional-source.ts";
import { sharedSocialRouteKit } from "../route-kit/shared-runtime.ts";
import { createPriceAlertRoutes } from "./route.ts";
import { dropCoin, readCoinState, readWaitingCoins, saveTurn } from "./store.ts";
import { readSupplyNow } from "./supply.ts";
import { createPriceAlertWatch, PRICE_ALERT_TICK_MS } from "./watch.ts";

const COIN_SHARED_MS = 10_000;

/** Coins one request looks up at a time. */
const COINS_AT_ONCE = 6;

const readCoin = async (coinType: string) =>
  (await readListedCoinMarkets(socialFeedDatabase(), [coinType], { nowMs: Date.now(), trackedPoolMarket: readTrackedPoolMarket })).get(coinType) ?? null;

/** Each coin is its own shared read, so accounts that watch the same coin share it whatever else they watch. */
const coinOf = (coinType: string) => publicReadCache("market")(`price-alerts.coin:${coinType}`, () => readCoin(coinType), COIN_SHARED_MS);

async function coinsOf(coinTypes: readonly string[]): Promise<ReadonlyMap<string, ListedCoinMarket>> {
  const coins = new Map<string, ListedCoinMarket>();
  for (let index = 0; index < coinTypes.length; index += COINS_AT_ONCE) {
    for (const coin of await Promise.all(coinTypes.slice(index, index + COINS_AT_ONCE).map(coinOf))) if (coin) coins.set(coin.card.coin_type, coin);
  }
  return coins;
}

/** The atoms of a coin in circulation now, from no earlier answer. Null when that cannot be told. */
const circulatingNow = ({ card, launched }: ListedCoinMarket) => optionalSource("price_alert_supply",
  () => (launched ? readSupplyNow(socialFeedDatabase(), card.coin_type) : readCirculatingNow(card.coin_type)), null);

const database = () => autocommitReader(primaryPool(), "social", { label: "social.price_alerts" });

export function priceAlertRoutes(): ReturnType<typeof createPriceAlertRoutes> {
  return processSingleton("social.price-alert-routes", () => createPriceAlertRoutes({
    kit: sharedSocialRouteKit(), database, coinsOf, circulatingNow,
  }));
}

/** The watch over every waiting alert, in one API process at a time. */
export function createPriceAlertJob({ redis, namespace, visible, coinsAtOnce }: Readonly<{
  redis: RedisCommands;
  namespace: string;
  visible: () => boolean;
  coinsAtOnce: number;
}>) {
  const watch = createPriceAlertWatch({
    waitingCoins: () => readWaitingCoins(database()),
    coinState: (coinType) => readCoinState(database(), coinType),
    coinOf: readCoin,
    replica: socialFeedDatabase,
    market: defaultMarketDataDependencies,
    save: (turn) => withTransaction(primaryPool(), (transaction) => saveTurn(transaction.forModule("social"), turn), { label: "social.price_alert_check" }),
    drop: (coinType) => withTransaction(primaryPool(), (transaction) => dropCoin(transaction.forModule("social"), coinType), { label: "social.price_alert_drop" }),
    limits: { coinsAtOnce },
  });
  return createLeasedJob({ redis, lease: `${namespace}:price-alerts:lease`, leaseMs: 6 * PRICE_ALERT_TICK_MS, visible, run: watch.tick, settled: watch.settled });
}
