import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import {
  SOCIAL_TRADE_BASE_COINS,
  SOCIAL_TRADE_MAX_SLIPPAGE_BPS,
  SOCIAL_TRADE_MIN_SLIPPAGE_BPS,
} from "@blast/core/modules/social/contracts/trades.ts";
import { socialCoinTypeSchema, socialPositiveAtomsSchema, socialUuidSchema } from "./primitives.ts";

/**
 * Many trades in one transaction, so one wallet pop-up: Sell all, and the quick buys and sells pressed one after the
 * other (Jose, 2026-12-24). Trades that do not fit come back in `later`, for another call once this transaction has
 * landed. One that cannot trade comes back in `left_out` with its reason and never stops the others. `coin_type` is
 * the coin a trade buys or sells, not what pays for it, and names the trade in the answer.
 */
export const TRADE_BATCH_PATH = "/api/social/trades/batch";
/** The most trades one call names; a wallet with more coins to sell sends the rest as `later` ones. */
export const TRADE_BATCH_MAX = 100;
/** Room for `TRADE_BATCH_MAX` sales with ordinary type names, or for dozens of sealed quotes. */
export const TRADE_BATCH_BODY_BYTES = 64 * 1_024;

const launchId = z.string().regex(SUI_OBJECT_ID_PATTERN);
const quoteId = z.string().min(1).max(3_000);

const tradeSchema = z.discriminatedUnion("kind", [
  /** A trade through pools, just as the quote service offered it: its pools, amounts and minimum are sealed in `quote_id`. */
  z.strictObject({ kind: z.literal("quote"), coin_type: socialCoinTypeSchema, quote_id: quoteId }),
  /** A buy on the coin's curve with `amount` of the curve's own quote coin, or with what `quote_id` swaps into it. */
  z.strictObject({
    kind: z.literal("curve_buy"),
    coin_type: socialCoinTypeSchema,
    launch_id: launchId,
    amount: socialPositiveAtomsSchema.optional(),
    quote_id: quoteId.optional(),
    /** The least of the coin it may bring. */
    min_out: socialPositiveAtomsSchema,
  }),
  /** A sale the server prices itself, on the coin's curve (`launch_id`) or its pools. */
  z.strictObject({
    kind: z.literal("sale"),
    coin_type: socialCoinTypeSchema,
    /** What the trader saw in the wallet; never more is sold. */
    amount: socialPositiveAtomsSchema,
    /** The least it may bring, from the figure on screen: a fresh price below it leaves the coin out. */
    min_out: socialPositiveAtomsSchema,
    launch_id: launchId.optional(),
    payout: z.enum(["sui", "usdc"]),
    slippage_bps: z.number().int().min(SOCIAL_TRADE_MIN_SLIPPAGE_BPS).max(SOCIAL_TRADE_MAX_SLIPPAGE_BPS),
  }),
]);

export const tradeBatchRequestSchema = z.strictObject({
  trades: z.array(tradeSchema).min(1).max(TRADE_BATCH_MAX),
}).refine(({ trades }) => new Set(trades.map((trade) => trade.coin_type)).size === trades.length)
  .refine(({ trades }) => trades.every((trade) => {
    if (trade.kind === "curve_buy") return (trade.amount === undefined) !== (trade.quote_id === undefined);
    return trade.kind === "quote" || (trade.coin_type !== SOCIAL_TRADE_BASE_COINS.sui && trade.coin_type !== SOCIAL_TRADE_BASE_COINS[trade.payout]);
  }));

/**
 * Why a trade is left out: `no_market` nothing trades the coin, `price_moved` it now brings less than the trader's
 * limit, `insufficient_balance` the wallet holds too little of what it gives, `cannot_trade` it fails on Sui,
 * `try_again` its price is too old or could not be read, `exchange_updated` its route needs a package version Blast has
 * not checked yet.
 */
export const TRADE_BATCH_REASONS = ["no_market", "price_moved", "insufficient_balance", "cannot_trade", "try_again", "exchange_updated"] as const;

const expiry = z.number().int().positive();

export const tradeBatchBuildSchema = z.object({
  sender: z.string().regex(SUI_OBJECT_ID_PATTERN),
  /** The transaction's trades, in its order. All of them land, or none. */
  trades: z.array(z.object({
    coin_type: socialCoinTypeSchema,
    /** What the wallet gives, before anything is swapped on the way to a curve. */
    in_coin: socialCoinTypeSchema,
    amount_in: socialPositiveAtomsSchema,
    out_coin: socialCoinTypeSchema,
    expected_out: socialPositiveAtomsSchema,
    /** Checked on chain for this trade alone: the transaction fails below it. */
    min_out: socialPositiveAtomsSchema,
    /** How many of the transaction's commands follow its own, so a command that failed on Sui names its trade. */
    commands_after: z.number().int().nonnegative(),
  })),
  /** For the next transaction: this one is full, or the trade only works once this one has landed. */
  later: z.array(socialCoinTypeSchema),
  left_out: z.array(z.object({ coin_type: socialCoinTypeSchema, reason: z.enum(TRADE_BATCH_REASONS) })),
  /** Null when nothing could trade. */
  transaction: z.discriminatedUnion("payer", [
    z.object({ payer: z.literal("blast"), reservation_id: socialUuidSchema, transaction_bytes: z.string().min(1).max(200_000), expires_at_ms: expiry }),
    /** Blast's gas is unavailable and the wallet can pay its own. */
    z.object({ payer: z.literal("wallet"), transaction_kind_bytes: z.string().min(1).max(200_000), expires_at_ms: expiry }),
  ]).nullable(),
});

export type TradeBatchRequest = z.infer<typeof tradeBatchRequestSchema>;
export type BatchTrade = TradeBatchRequest["trades"][number];
export type TradeBatchReason = (typeof TRADE_BATCH_REASONS)[number];
export type TradeBatchBuild = z.infer<typeof tradeBatchBuildSchema>;
