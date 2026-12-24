/** The smallest trades a chart can ask for, in USD. Few and fixed, so every chart of a coin shares one cached answer per size. */
export const TRADE_MIN_USD = [1, 10, 50, 100, 500] as const;
export type TradeMinUsd = (typeof TRADE_MIN_USD)[number];

/**
 * How many trades every read of a size asks for: one more number would be one more cached answer, and a costly search at
 * the indexer. A trade is about 1.35 KB, so a full page stays under the 256 KB the server shares between readers.
 */
export const SIZED_TRADES = 150;
