/** The smallest trades a chart can ask for, in USD. Few and fixed, so every chart of a coin shares one cached answer per size. */
export const TRADE_MIN_USD = [1, 10, 50, 100, 500] as const;
export type TradeMinUsd = (typeof TRADE_MIN_USD)[number];
