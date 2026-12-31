import { z } from "zod";

/** The perps markets as the iPhone app shows them, on both venues. */
export const APP_PERPS_MARKETS_PATH = "/api/social/app/perps/markets";
export const APP_PERPS_MARKET_PATH = "/api/social/app/perps/markets/:market_id";
export const APP_PERPS_MARKET_LINES_PATH = "/api/social/app/perps/markets/lines";
export const APP_PERPS_MARKET_CANDLES_PATH = "/api/social/app/perps/markets/:market_id/candles";
export const APP_PERPS_MARKET_LIVE_PATH = "/api/social/app/perps/markets/:market_id/live";

export const APP_PERP_VENUES = ["aftermath", "parchment"] as const;
export type AppPerpVenue = (typeof APP_PERP_VENUES)[number];
export const appPerpMarketIdSchema = z.string().regex(/^(?:aftermath|parchment):0x[0-9a-f]{64}$/);

const usd = z.string().regex(/^\d+\.\d{2}$/);
/** Prices and sizes keep the digits that count. */
const amount = z.string().regex(/^\d+(?:\.\d+)?$/);
const atMs = z.number().int().positive();
const leverage = z.number().int().min(1).max(1_000);

/** Why a market can't be opened. More will come, so an unknown one is a plain no. */
export const APP_PERP_REFUSALS = ["perps_off", "perps_leverage", "market_closed", "market_full", "price_stale"] as const;
export type AppPerpRefusal = Readonly<{ code: (typeof APP_PERP_REFUSALS)[number] } & Record<string, unknown>>;

export const APP_PERP_CANDLE_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type AppPerpCandleInterval = (typeof APP_PERP_CANDLE_INTERVALS)[number];
export const appPerpCandleIntervalSchema = z.enum(APP_PERP_CANDLE_INTERVALS);
export const APP_PERP_CANDLES = 500;
export const appPerpCandleLimitSchema = z.coerce.number().int().min(1).max(APP_PERP_CANDLES);
/**
 * `newest` of the last candles that the app has, sent back as it came: the start of the last one and, after the dash, when
 * they were read. Answers of servers that read earlier than that bring no candles. A start alone works too.
 */
export const appPerpAfterSchema = z.string().regex(/^[1-9]\d{12}(?:-[1-9]\d{12})?$/);

const readMs = z.number().int().positive();
const count = z.number().int().nonnegative();
export const appPerpMarketSchema = z.object({
  market_id: appPerpMarketIdSchema, venue: z.enum(APP_PERP_VENUES), symbol: z.string(), name: z.string(), logo_url: z.url().nullable(), category: z.literal("crypto"),
  price_usd: amount.nullable(), /** Null where the venue has only one price. */ mark_price_usd: amount.nullable(), price_at_ms: atMs.nullable(), stale: z.boolean(),
  change_24h_bps: z.number().int().nullable(), volume_24h_usd: usd.nullable(), open_interest_usd: usd.nullable(),
  /** Of the open positions, not of their money. */
  longs_share_bps: z.number().int().min(0).max(10_000).nullable(), longs_count: count.nullable(), shorts_count: count.nullable(), longs_count_of: z.literal("open_positions"), longs_at_ms: atMs.nullable(),
  min_leverage: leverage, max_leverage: leverage, min_size_usd: usd,
  /** Aftermath: the share of a position's size that its margin must stay above. Null at Parchment, which has no such share. */
  maintenance_bps: amount.nullable(),
  /** The largest new position that the market takes now, before the person's own limits. Null while it isn't known. */
  max_size_usd: z.object({ long: usd, short: usd }).nullable(),
  /** Parchment: the most that one win pays in dollars, and how many times its margin from each leverage on. Null where nothing limits it, or while that isn't known. */
  win_limit: z.object({ usd, steps: z.array(z.object({ leverage, times: z.number().positive() })) }).nullable(),
  /** What a long pays an hour. Below zero the shorts pay. Null where nobody pays for time. */
  funding_bps_hour: z.string().regex(/^-?\d+(?:\.\d+)?$/).nullable(), /** Aftermath: of the size. Parchment: of a win. */ venue_fee_bps: amount,
  status: z.enum(["open", "close_only", "closed", "paused"]), closes_at_ms: atMs.nullable(), /** The venue closes every position at `closes_at_ms`. */ force_close: z.boolean(),
  can_open: z.boolean(), can_close: z.boolean(), can_increase: z.boolean(), can_add_margin: z.boolean(), can_close_part: z.boolean(),
  /** Why it can't be opened now. */
  refusal: z.looseObject({ code: z.enum(APP_PERP_REFUSALS) }).nullable(),
});
export type AppPerpMarket = Readonly<z.infer<typeof appPerpMarketSchema>>;
export const appPerpMarketsSchema = z.object({
  markets: z.array(appPerpMarketSchema),
  /** A venue that doesn't answer now. Keep its markets on the screen as they were. */
  missing_venues: z.array(z.enum(APP_PERP_VENUES)), next_read_ms: readMs,
});
export const appPerpMarketAnswerSchema = z.object({ market: appPerpMarketSchema, next_read_ms: readMs });
/** Dollars. An interval without a price has no candle. */
export const appPerpCandleSchema = z.object({ bucket_start: atMs, open: amount, high: amount, low: amount, close: amount, volume_usd: usd.nullable() });
export type AppPerpCandle = Readonly<z.infer<typeof appPerpCandleSchema>>;
const candlesOf = { market_id: appPerpMarketIdSchema, interval: appPerpCandleIntervalSchema, candles: z.array(appPerpCandleSchema).max(APP_PERP_CANDLES) };
export const appPerpCandlesSchema = z.object({ ...candlesOf, newest: appPerpAfterSchema.nullable() });
export const appPerpLiveSchema = z.object({
  market: appPerpMarketSchema, ...candlesOf, newest: appPerpAfterSchema.nullable(), /** Candles are missing: read the chart in full again. */ gap: z.boolean(), next_read_ms: readMs,
});
/** The last 24 hours for the small line in a list. */
export const APP_PERP_LINE_POINTS = 96;
export const appPerpLinesSchema = z.object({
  /** The first point's quarter of an hour. The others follow in the same steps. */
  from_ms: atMs, step_ms: readMs,
  lines: z.array(z.object({
    market_id: appPerpMarketIdSchema,
    /** Null when the venue doesn't answer. A point is null before the market's first price; a quiet quarter keeps the last one. */
    prices_usd: z.array(amount.nullable()).length(APP_PERP_LINE_POINTS).nullable(),
  })),
  next_read_ms: readMs,
});
export type AppPerpLines = Readonly<z.infer<typeof appPerpLinesSchema>>;
