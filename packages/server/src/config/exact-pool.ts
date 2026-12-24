import { fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { poolRegistrationsFromEnvironment } from "./runtime-config.ts";

/** The operator's registrations, checked against the coin list: a coin that joined the list retires its own. */
export const poolRegistrations = fromCatalog(() => poolRegistrationsFromEnvironment());
export const exactPool = () => poolRegistrations().exactPool;

/** One cached primary market per pair for discovery prices and coin details. */
export const marketPools = fromCatalog(({ tracked }) => [...tracked, ...poolRegistrations().previews]);
export type MarketPool = ReturnType<typeof marketPools>[number] | NonNullable<ReturnType<typeof exactPool>>;

/** Only full registrations qualify for single-coin reads ahead of catalog publication. */
export const exactPools = fromCatalog(() => {
  const { exactPool: exact, previews } = poolRegistrations();
  const registered = previews.filter((coin) => "symbol" in coin);
  return exact ? [...registered, exact] : registered;
});
export const isExactPoolCoin = (coinType: string) => exactPools().some((coin) => coin.coinType === coinType);

/** Metadata for data already selected by id. Never a source for lists, searches or ranking. */
export const poolDetails = fromCatalog(({ tracked }) => [...tracked, ...exactPools()]);

/** Every pool of a coin, the charted one first. */
export function poolKeysOf(coin: MarketPool): readonly string[] {
  if ("poolKeys" in coin) return coin.poolKeys;
  return "additionalTapePool" in coin && coin.additionalTapePool ? [coin.poolKey, coin.additionalTapePool] : [coin.poolKey];
}
