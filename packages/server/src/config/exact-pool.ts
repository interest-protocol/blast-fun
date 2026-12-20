import { INDEXED_POOL_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { exactPoolFromEnvironment } from "./runtime-config.ts";

export const exactPool = exactPoolFromEnvironment();

/** Metadata for data already selected by id. Never a source for lists, searches or ranking. */
export const poolDetails = exactPool ? [...INDEXED_POOL_COINS, exactPool] : INDEXED_POOL_COINS;
