import { z } from "zod";

/** The app's lists around perps: orders that wait, what happened to orders, funding, and the order book. Aftermath only. */
export const APP_PERPS_WAITING_PATH = "/api/social/app/perps/waiting-orders";
export const APP_PERPS_ORDER_HISTORY_PATH = "/api/social/app/perps/order-history";
export const APP_PERPS_FUNDING_PATH = "/api/social/app/perps/funding";
export const APP_PERPS_MARKET_FUNDING_PATH = "/api/social/app/perps/markets/:market_id/funding";
export const APP_PERPS_BOOK_PATH = "/api/social/app/perps/markets/:market_id/book";

export const appPerpsMarketIdSchema = z.string().regex(/^aftermath:0x[0-9a-f]{64}$/);
export const appPerpsCursorSchema = z.string().regex(/^[1-9]\d{12}$/);
export const APP_FUNDING_DAYS = { "1d": 1, "7d": 7, "30d": 30 } as const;
export const appFundingRangeSchema = z.enum(["1d", "7d", "30d"]);
export type AppFundingRange = z.infer<typeof appFundingRangeSchema>;

export const appBookLevelsSchema = z.coerce.number().int().min(1).max(50);

const amount = z.string().regex(/^\d+(?:\.\d+)?$/);
const usd = z.string().regex(/^\d+\.\d{2}$/);
/** Below zero when it left the person. */
const signedUsd = z.string().regex(/^-?\d+\.\d{2}$/);
const atMs = z.number().int().positive();
const waitingOrderId = z.string().regex(/^aftermath:0x[0-9a-f]{64}:\d{1,39}$/);
const market = { market_id: appPerpsMarketIdSchema, symbol: z.string() };

export const appWaitingOrdersSchema = z.object({
  orders: z.array(z.object({
    waiting_order_id: waitingOrderId,
    /** The app's own order that placed it. Null for one placed somewhere else. */
    order_id: z.string().nullable(),
    ...market,
    /** The position's direction, also for an order that makes it smaller. */
    direction: z.enum(["long", "short"]),
    action: z.enum(["limit_open", "limit_close"]),
    /** `expired` can't fill any more, but holds its margin until it is cancelled. */
    status: z.enum(["waiting", "partly_filled", "expired"]),
    limit_price_usd: amount,
    size: amount, filled_size: amount, left_size: amount, filled_bps: z.number().int().min(0).max(10_000),
    expires_at_ms: atMs.nullable(),
  })),
  /** Margin that waits for orders to fill, by market. */
  held: z.array(z.object({ market_id: appPerpsMarketIdSchema, usd })),
  next_read_ms: z.number().int().positive(),
});
export type AppWaitingOrders = Readonly<z.infer<typeof appWaitingOrdersSchema>>;

export const appOrderEventsSchema = z.object({
  events: z.array(z.object({
    event_id: z.string(), event: z.enum(["placed", "filled", "cancelled"]), at_ms: atMs, transaction_id: z.string(), ...market,
    /** Null for an order that filled at once and never waited. */
    waiting_order_id: waitingOrderId.nullable(),
    side: z.enum(["buy", "sell"]), price_usd: amount, size: amount, size_usd: usd,
    /** Below zero when the venue paid. Null when nothing filled. */
    fee_usd: signedUsd.nullable(),
    profit_usd: signedUsd.nullable(),
  })),
  next_cursor: appPerpsCursorSchema.nullable(),
  next_read_ms: z.number().int().positive(),
});
export type AppOrderEvents = Readonly<z.infer<typeof appOrderEventsSchema>>;

export const appFundingSchema = z.object({
  payments: z.array(z.object({ payment_id: z.string(), at_ms: atMs, transaction_id: z.string(), ...market, usd: signedUsd })),
  next_cursor: appPerpsCursorSchema.nullable(),
  next_read_ms: z.number().int().positive(),
});
export type AppFunding = Readonly<z.infer<typeof appFundingSchema>>;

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

/** What a person asks a price for, besides a trade that fills now. The other actions are in the perps contract. */
const typedUsd = z.string().regex(/^\d{1,9}(?:\.\d{1,2})?$/);
const typedPrice = z.string().regex(/^\d{1,9}(?:\.\d{1,9})?$/);
export const appPerpsPositionIdSchema = z.string().regex(/^aftermath:\d{1,20}:0x[0-9a-f]{64}$/);
const leverage = z.number().int().min(1).max(100);
const limit = { limit_price_usd: typedPrice, mode: z.enum(["standard", "post_only"]), expires_in_s: z.number().int().positive() };
export const appWaitingQuoteRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("limit_open"), market_id: appPerpsMarketIdSchema, direction: z.enum(["long", "short"]), spend_usd: typedUsd, /** Left out when the market already has one. */ leverage: leverage.optional(), ...limit }),
  z.strictObject({ action: z.literal("limit_close"), position_id: appPerpsPositionIdSchema, share_bps: z.number().int().min(1).max(10_000), ...limit }),
  z.strictObject({ action: z.literal("cancel_waiting"), waiting_order_ids: z.array(waitingOrderId).min(1).max(100) }),
  z.strictObject({ action: z.literal("take_back"), market_ids: z.array(appPerpsMarketIdSchema).min(1).max(100) }),
  z.strictObject({ action: z.literal("set_leverage"), position_id: appPerpsPositionIdSchema, leverage, take_out_usd: typedUsd }),
]);
export type AppWaitingQuoteRequest = Readonly<z.infer<typeof appWaitingQuoteRequestSchema>>;

/** The `waiting` part of a limit order's price. */
export const appWaitingTermsSchema = z.object({
  mode: limit.mode, /** After rounding to the market's step: the price in the bytes. */ limit_price_usd: amount,
  /** From the market's price now. Below zero for a lower limit. */
  distance_bps: z.number().int(), expires_at_ms: atMs, held_usd: usd, fills_now_size: amount, waits_size: amount,
  fee_if_filled_now_usd: signedUsd, fee_if_waited_usd: signedUsd,
});
export type AppWaitingTerms = Readonly<z.infer<typeof appWaitingTermsSchema>>;
