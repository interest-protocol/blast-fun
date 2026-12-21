import { INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { exactPoolFromEnvironment, previewMarketsFromEnvironment } from "./runtime-config.ts";

export const exactPool = exactPoolFromEnvironment();

/** Metadata for data already selected by id. Never a source for lists, searches or ranking. */
export const poolDetails = exactPool ? [...INDEXED_POOL_COINS, exactPool] : INDEXED_POOL_COINS;

/** Dev reads main's cached market data before its coin catalog ships. */
export const marketPools = [...INDEXED_POOL_COINS, ...previewMarketsFromEnvironment()];
