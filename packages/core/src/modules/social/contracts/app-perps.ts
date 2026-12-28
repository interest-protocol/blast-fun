import { z } from "zod";

import { appWaitingQuoteRequestSchema, appWaitingTermsSchema } from "./app-perps-orders.ts";

/** Perps in the iPhone app, on both venues. The phone signs; the server prices, builds, records and sends as for every order. */
export const APP_PERPS_MARKETS_PATH = "/api/social/app/perps/markets";
export const APP_PERPS_MARKET_PATH = "/api/social/app/perps/markets/:market_id";
export const APP_PERPS_MARKET_LINES_PATH = "/api/social/app/perps/markets/lines";
export const APP_PERPS_MARKET_CANDLES_PATH = "/api/social/app/perps/markets/:market_id/candles";
export const APP_PERPS_MARKET_LIVE_PATH = "/api/social/app/perps/markets/:market_id/live";
export const APP_PERPS_QUOTES_PATH = "/api/social/app/perps/quotes";
export const APP_PERPS_POSITIONS_PATH = "/api/social/app/perps/positions";
export const APP_PERPS_HISTORY_PATH = "/api/social/app/perps/history";
export const APP_PERPS_TERMS_PATH = "/api/social/app/perps-terms";

export const APP_PERP_VENUES = ["aftermath", "parchment"] as const;
export type AppPerpVenue = (typeof APP_PERP_VENUES)[number];
export const appPerpMarketIdSchema = z.string().regex(/^(?:aftermath|parchment):0x[0-9a-f]{64}$/);
/** Aftermath: the account's number and the market. Parchment: its own number for the position. */
export const appPerpPositionIdSchema = z.string().regex(/^(?:aftermath:\d{1,20}:0x[0-9a-f]{64}|parchment:\d{1,20})$/);
export const appPerpDirectionSchema = z.enum(["long", "short"]);
export type AppPerpDirection = z.infer<typeof appPerpDirectionSchema>;

export const APP_PERP_SIDES = [
  "perp_open", "perp_increase", "perp_add_margin", "perp_remove_margin", "perp_close", "perp_flip", "perp_withdraw", "perp_stop", "perp_leverage", "perp_limit", "perp_unwait",
] as const;
export type AppPerpSide = (typeof APP_PERP_SIDES)[number];
/** `perp_return`: the money of a close at Parchment, in a transaction of its own. `perp_take_back`: a request that nobody filled. */
export const APP_PERP_STEP_KINDS = ["perp_trade", "perp_return", "perp_take_back"] as const;
export type AppPerpStepKind = (typeof APP_PERP_STEP_KINDS)[number];
export const APP_PERP_STATES = [
  "filling", "returning", "placing", "removing", "opened", "changed", "closed", "flipped", "placed", "removed",
  "not_opened", "not_changed", "not_closed", "not_flipped", "not_placed", "not_removed",
] as const;
export const APP_PERP_STOP_REASONS = ["no_liquidity", "venue_refused", "venue_expired", "taken_back", "limit_fills_now", "already_filled", "already_gone"] as const;

const usd = z.string().regex(/^\d+\.\d{2}$/);
const signedUsd = z.string().regex(/^-?\d+\.\d{2}$/);
/** Prices and sizes keep the digits that count. */
const amount = z.string().regex(/^\d+(?:\.\d+)?$/);
const whole = z.string().regex(/^\d+$/);
const atMs = z.number().int().positive();

const typedUsd = z.string().regex(/^\d{1,9}(?:\.\d{1,2})?$/);
const typedPrice = z.string().regex(/^\d{1,9}(?:\.\d{1,9})?$/);
const leverage = z.number().int().min(1).max(1_000);
const slippage = z.number().int().min(10).max(500).optional();
const stops = { stop_loss_usd: typedPrice.nullable().optional(), take_profit_usd: typedPrice.nullable().optional() };
const position = { position_id: appPerpPositionIdSchema };
export const appPerpTradeRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("open"), market_id: appPerpMarketIdSchema, direction: appPerpDirectionSchema, spend_usd: typedUsd, leverage, slippage_bps: slippage, ...stops }),
  z.strictObject({ action: z.literal("increase"), ...position, spend_usd: typedUsd, slippage_bps: slippage }),
  z.strictObject({ action: z.literal("add_margin"), ...position, amount_usd: typedUsd }),
  z.strictObject({ action: z.literal("remove_margin"), ...position, amount_usd: typedUsd }),
  z.strictObject({ action: z.literal("close"), ...position, share_bps: z.number().int().min(1).max(10_000), slippage_bps: slippage }),
  z.strictObject({ action: z.literal("flip"), ...position, leverage: leverage.optional(), slippage_bps: slippage, ...stops }),
  z.strictObject({ action: z.literal("set_stop"), ...position, stop_loss_usd: typedPrice.nullable(), take_profit_usd: typedPrice.nullable() }),
  /** Free money of one account back to the wallet, all of it. */
  z.strictObject({ action: z.literal("withdraw"), account_id: z.string().regex(/^0x[0-9a-f]{64}$/) }),
]);
export type AppPerpTradeRequest = Readonly<z.infer<typeof appPerpTradeRequestSchema>>;
export type AppPerpAction = AppPerpTradeRequest["action"] | z.infer<typeof appWaitingQuoteRequestSchema>["action"];

/** Any action, with the number of the contract list inside the app. */
export const appPerpQuoteRequestSchema = z.looseObject({ contracts_version: z.number().int().min(1).max(1_000_000) })
  .transform(({ contracts_version: contractsVersion, ...rest }) => ({ contractsVersion, rest }))
  .pipe(z.object({ contractsVersion: z.number(), rest: z.union([appPerpTradeRequestSchema, appWaitingQuoteRequestSchema]) }))
  .transform(({ contractsVersion, rest }) => ({ contractsVersion, request: rest }));
export type AppPerpQuoteRequest = Readonly<z.output<typeof appPerpQuoteRequestSchema>>;

export const APP_PERP_REFUSALS = [
  "not_enough_dollars", "balance_unknown", "order_open", "network_fee_unavailable", "app_update_needed", "too_small", "too_large", "no_liquidity", "already_gone",
  "perps_off", "perps_region", "perps_terms", "perps_leverage", "market_closed", "market_full", "position_pending", "price_stale", "min_hold", "margin_too_low", "part_too_small", "part_too_large",
  "other_direction_open", "account_changing", "stop_wrong", "stop_off", "order_is_waiting",
  "limit_fills_now", "limit_too_far", "too_many_waiting", "stop_is_set", "expiry_wrong", "limit_off", "position_open",
] as const;
export type AppPerpRefusal = Readonly<{ code: (typeof APP_PERP_REFUSALS)[number] } & Record<string, unknown>>;

const holding = z.object({ margin_usd: usd, size_usd: usd, size: amount, entry_price_usd: amount, liquidation_price_usd: amount.nullable() });
export type AppPerpHolding = Readonly<z.infer<typeof holding>>;
export const appPerpLiquidationSchema = z.object({
  price_usd: amount, distance_bps: z.number().int(), compared_with: z.enum(["mark", "price"]),
  /** Never moves once the position is open. */
  fixed: z.boolean(), takes: z.enum(["part", "all"]),
});
const venueFee = z.object({ usd: signedUsd });
/** What one price shows. An action fills what it changes and leaves the rest null. */
export const appPerpShownSchema = z.object({
  action: z.string(),
  market_id: appPerpMarketIdSchema.nullable(), position_id: appPerpPositionIdSchema.nullable(), direction: appPerpDirectionSchema.nullable(), leverage: leverage.nullable(),
  spend_usd: usd, margin_usd: usd.nullable(), size_usd: usd.nullable(), size: amount.nullable(),
  /** The largest `size_usd` that the venue takes now for this direction, position and leverage. Blast's own limit is `too_large`. */
  max_size_usd: usd.nullable(),
  price_usd: amount.nullable(), worst_price_usd: amount.nullable(), price_limit: z.enum(["enforced", "none"]).nullable(),
  fees: z.object({
    blast: z.object({ on: z.boolean(), usd, bps: z.number().int(), of: z.enum(["size", "profit"]) }), venue: venueFee, moving: z.null(), network: z.object({ usd, payer: z.literal("blast") }),
  }).nullable(),
  liquidation: appPerpLiquidationSchema.nullable(),
  most_you_can_lose_usd: usd.nullable(), max_payout_usd: usd.nullable(),
  before: holding.nullable(), after: holding.nullable(),
  closing: z.object({
    share_bps: z.number().int(), returns_usd: usd.nullable(), least_returns_usd: usd.nullable(), profit_usd: signedUsd.nullable(), fees_usd: usd.nullable(),
    /** A flip's old margin, which goes on into the new position. */
    stays_usd: usd.nullable(),
    /** The venue may close all of it when the part no longer fits. */
    may_close_all: z.boolean(),
    /** Won, and still to be paid by the venue when the close ended. */
    waiting_payout_usd: usd.nullable().optional(),
  }).nullable(),
  opening: z.object({ size: amount, size_usd: usd, fees_usd: usd }).nullable(),
  removes: z.object({
    stop: z.boolean(), waiting_orders: z.number().int(),
    /** Orders that a full close leaves waiting, because Aftermath's service doesn't answer and nobody can name them. They can open a position again. */
    waiting_orders_left: z.number().int().optional(),
  }).nullable(),
  stop_loss_usd: amount.nullable(), take_profit_usd: amount.nullable(), stop_expires_at_ms: atMs.nullable(),
  waiting: appWaitingTermsSchema.nullable(),
  returns_usd: usd.nullable(), least_returns_usd: usd.nullable(), max_take_out_usd: usd.nullable(),
  /** The numbers as they are in the bytes. */
  exact: z.record(z.string(), z.unknown()).nullable(),
  setup_needed: z.boolean(),
  /** The most of Blast's fee that this trade allows: at Aftermath only the first that opens, at Parchment each one. Null when it allows none. */
  allows_fee_bps: z.number().nullable(),
});
export type AppPerpShown = Readonly<z.infer<typeof appPerpShownSchema>>;
export const appPerpQuoteSchema = appPerpShownSchema.extend({
  quote_id: z.string().nullable(), expires_at_ms: atMs.nullable(), can_order: z.boolean(),
  refusal: z.looseObject({ code: z.enum(APP_PERP_REFUSALS) }).nullable(), next_read_ms: z.number().int().positive(),
});
export type AppPerpQuote = Readonly<z.infer<typeof appPerpQuoteSchema>>;

/** The key that owns a perps account, and the transaction that made it as the person signed it. Null when it was made somewhere else. */
export const appPerpAccountSchema = z.object({
  venue: z.enum(APP_PERP_VENUES), status: z.enum(["ready", "missing", "unavailable"]), free_usd: usd.nullable(), held_usd: usd.nullable(), waiting_payout_usd: usd.nullable(),
  account_id: z.string().nullable(), key_id: z.string().nullable(), account_number: whole.nullable(),
  created: z.object({ transaction_id: z.string(), bytes: z.base64(), signature: z.base64() }).nullable(),
});

const venueSwitches = { open: z.boolean(), close: z.boolean(), withdraw: z.boolean(), limit: z.boolean(), stop: z.boolean() };
export const appPerpsConfigSchema = z.object({
  terms_version: z.string().min(1).max(32),
  venues: z.object({
    aftermath: z.object({ ...venueSwitches, fee_bps: z.number().int(), fee_on: z.literal("size"), cancel_all_markets: z.number().int() }),
    parchment: z.object({ ...venueSwitches, fee_bps: z.number().int(), fee_on: z.literal("profit") }),
  }),
  max_margin_usd: usd, max_leverage: z.number().int().nullable(),
});
export type AppPerpsConfig = Readonly<z.infer<typeof appPerpsConfigSchema>>;

export const appPerpPositionsSchema = z.object({
  /** False when a venue could not be read: its positions are missing, not gone. */
  complete: z.boolean(), unavailable: z.array(z.enum(APP_PERP_VENUES)),
  accounts: z.array(appPerpAccountSchema),
  positions: z.array(z.object({
    position_id: appPerpPositionIdSchema, market_id: appPerpMarketIdSchema, direction: appPerpDirectionSchema, opened_at_ms: atMs.nullable(),
    size_usd: usd, size: amount, margin_usd: usd, leverage, entry_price_usd: amount, price_usd: amount.nullable(),
    /** After every fee. Null without a fresh price. */
    if_closed_now: z.object({ profit_usd: signedUsd, returns_usd: usd, fees_usd: usd }).nullable(),
    funding_usd: signedUsd.nullable(), liquidation: appPerpLiquidationSchema.nullable(),
    can_increase: z.boolean(), can_add_margin: z.boolean(), max_remove_margin_usd: usd, max_close_part_bps: z.number().int().min(0).max(9_999),
    reductions: z.array(z.object({ kind: z.string(), at_ms: atMs, closed_usd: usd, lost_usd: usd })),
    stop_loss_usd: amount.nullable(), take_profit_usd: amount.nullable(),
    stop: z.object({
      ticket_id: z.string(), made_in: z.string().nullable(), status: z.enum(["watching", "not_watching", "running", "late", "failed", "ended"]),
      expires_at_ms: atMs, reached_at_ms: atMs.nullable(), problem: z.enum(["no_liquidity", "venue_paused", "refused", "unknown"]).nullable(),
    }).nullable(),
    /** When a stop ran and closed only a part. What is left has no stop. */
    stop_left_part_at_ms: atMs.nullable(),
    force_close_at_ms: atMs.nullable(), pending: z.string().nullable(), as_of_ms: atMs,
  })),
  next_read_ms: z.number().int().positive(),
});
export type AppPerpPositions = Readonly<z.infer<typeof appPerpPositionsSchema>>;
export type AppPerpPosition = AppPerpPositions["positions"][number];

export const APP_PERP_ENDS = ["person", "limit_order", "stop_loss", "take_profit", "liquidated", "reduced_by_venue", "max_payout", "session_end"] as const;
/** Every close of a position or of a part, newest first. An amount is null where the venue doesn't tell it. */
export const appPerpHistorySchema = z.object({
  /** False when a venue could not be read. Its trades are missing here and on the pages after it, so ask again from the start. */
  complete: z.boolean(), unavailable: z.array(z.enum(APP_PERP_VENUES)),
  trades: z.array(z.object({
    trade_id: z.string(), venue: z.enum(APP_PERP_VENUES), market_id: appPerpMarketIdSchema, symbol: z.string(), direction: appPerpDirectionSchema.nullable(),
    closed_at_ms: atMs, opened_at_ms: atMs.nullable(), transaction_id: z.string(),
    /** The app's own order that closed it. */
    order_id: z.string().nullable(),
    /** `limit_order`: one that waited. Null for a close outside the app. */
    ended_by: z.enum(APP_PERP_ENDS).nullable(),
    /** At the closing price at Aftermath, at the opening price at Parchment, as each counts a position. */
    size: amount.nullable(), size_usd: usd.nullable(), average_price_usd: amount.nullable(),
    /** After the fees of the close. The fee of the opening is not in it. */
    profit_usd: signedUsd.nullable(), fees_usd: signedUsd.nullable(),
    /** The part of the profit that the venue still had to pay when it closed. */
    waiting_payout_usd: usd.nullable(),
    stop: z.object({ asked_usd: amount, reached_at_ms: atMs, closed_at_ms: atMs, average_price_usd: amount }).nullable(),
  })),
  /** A page may be empty and still have a next one. */
  next_cursor: z.string().regex(/^[1-9]\d{12}$/).nullable(),
  next_read_ms: z.number().int().positive(),
});
export type AppPerpHistory = Readonly<z.infer<typeof appPerpHistorySchema>>;
export type AppPerpTrade = AppPerpHistory["trades"][number];
export const appPerpTermsRequestSchema = z.strictObject({ version: z.string().min(1).max(32), adult: z.literal(true), country_allowed: z.literal(true) });
export const APP_PERP_CANDLE_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type AppPerpCandleInterval = (typeof APP_PERP_CANDLE_INTERVALS)[number];
export const appPerpCandleIntervalSchema = z.enum(APP_PERP_CANDLE_INTERVALS);
export const APP_PERP_CANDLES = 500;
export const appPerpCandleLimitSchema = z.coerce.number().int().min(1).max(APP_PERP_CANDLES);
/** `newest` of the last live answer: the start of the last candle that the app has. */
export const appPerpAfterSchema = z.string().regex(/^[1-9]\d{12}$/);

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
  /** What a long pays an hour. Below zero the shorts pay. Null where nobody pays for time. */
  funding_bps_hour: z.string().regex(/^-?\d+(?:\.\d+)?$/).nullable(), /** Aftermath: of the size. Parchment: of a win. */ venue_fee_bps: amount,
  status: z.enum(["open", "close_only", "closed", "paused"]), closes_at_ms: atMs.nullable(), /** The venue closes every position at `closes_at_ms`. */ force_close: z.boolean(),
  can_open: z.boolean(), can_close: z.boolean(), can_increase: z.boolean(), can_add_margin: z.boolean(), can_close_part: z.boolean(),
  /** Why it can't be opened now. The country and the terms are checked with the price. */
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
export const appPerpCandlesSchema = z.object(candlesOf);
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
