import { INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { poolRegistrationsFromEnvironment } from "./runtime-config.ts";

const { exactPool, previews } = poolRegistrationsFromEnvironment();
export { exactPool };

/** One cached primary market per pair for discovery prices and coin details. */
export const marketPools = [...INDEXED_POOL_COINS, ...previews];

/** Only full registrations qualify for single-coin reads ahead of catalog publication. */
const registered = previews.filter(coin => "symbol" in coin);
export const exactPools = exactPool ? [...registered, exactPool] : registered;
export const isExactPoolCoin = (coinType: string) => exactPools.some(coin => coin.coinType === coinType);

/** Metadata for data already selected by id. Never a source for lists, searches or ranking. */
export const poolDetails = exactPools.length ? [...INDEXED_POOL_COINS, ...exactPools] : INDEXED_POOL_COINS;
