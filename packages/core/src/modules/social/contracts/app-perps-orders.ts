import { z } from "zod";

/** A market's order book and its funding. Aftermath only. */
export const APP_PERPS_MARKET_FUNDING_PATH = "/api/social/app/perps/markets/:market_id/funding";
export const APP_PERPS_BOOK_PATH = "/api/social/app/perps/markets/:market_id/book";

export const appPerpsMarketIdSchema = z.string().regex(/^aftermath:0x[0-9a-f]{64}$/);
export const APP_FUNDING_DAYS = { "1d": 1, "7d": 7, "30d": 30 } as const;
export const appFundingRangeSchema = z.enum(["1d", "7d", "30d"]);
export type AppFundingRange = z.infer<typeof appFundingRangeSchema>;

export const appBookLevelsSchema = z.coerce.number().int().min(1).max(50);

const amount = z.string().regex(/^\d+(?:\.\d+)?$/);
const usd = z.string().regex(/^\d+\.\d{2}$/);
const atMs = z.number().int().positive();

export const appMarketFundingSchema = z.object({
  /** Hundredths of a percent for one hour. Above zero longs pay shorts. */
  rates: z.array(z.object({ at_ms: atMs, bps_hour: z.string().regex(/^-?\d+\.\d{4}$/) })),
});
export type AppMarketFunding = Readonly<z.infer<typeof appMarketFundingSchema>>;

const level = z.object({ price_usd: amount, size: amount, /** This level and every better one. */ sum_usd: usd });
export const appOrderBookSchema = z.object({
  market_id: appPerpsMarketIdSchema, at_ms: atMs,
  /** Null while one side is empty. */
  mid_price_usd: amount.nullable(), spread_bps: z.string().regex(/^\d+\.\d$/).nullable(),
  /** Best price first. */
  bids: z.array(level), asks: z.array(level),
  next_read_ms: z.number().int().positive(),
});
export type AppOrderBook = Readonly<z.infer<typeof appOrderBookSchema>>;
