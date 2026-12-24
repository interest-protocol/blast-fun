import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import {
  SOCIAL_TRADE_BASE_COINS,
  SOCIAL_TRADE_MAX_SLIPPAGE_BPS,
  SOCIAL_TRADE_MIN_SLIPPAGE_BPS,
} from "@blast/core/modules/social/contracts/trades.ts";
import { socialCoinTypeSchema, socialPositiveAtomsSchema, socialUuidSchema } from "./primitives.ts";

/**
 * Sell all (Jose, 2026-12-24): the coins a trader picked, sold into SUI or
 * USDC in one transaction, so one wallet pop-up. Coins that do not fit come
 * back in `later`, for a second call once the first sale has landed. A coin
 * that cannot be sold comes back in `kept` with its reason and never stops
 * the others.
 */
export const SELL_ALL_PATH = "/api/social/trades/sell-all";
/** The most coins one call names; a wallet with more sends the rest as `later` coins. */
export const SELL_ALL_MAX_COINS = 100;
/** Room for `SELL_ALL_MAX_COINS` coins with ordinary type names. */
export const SELL_ALL_BODY_BYTES = 64 * 1_024;

const sellAllCoinSchema = z.strictObject({
  coin_type: socialCoinTypeSchema,
  /** What the trader saw in the wallet; never more is sold. */
  amount: socialPositiveAtomsSchema,
  /** The least this coin may bring, from the estimate on screen: a fresh price below it keeps the coin. */
  min_out: socialPositiveAtomsSchema,
  /** Still on its bonding curve. */
  launch_id: z.string().regex(SUI_OBJECT_ID_PATTERN).optional(),
});

export const sellAllRequestSchema = z.strictObject({
  payout: z.enum(["sui", "usdc"]),
  slippage_bps: z.number().int().min(SOCIAL_TRADE_MIN_SLIPPAGE_BPS).max(SOCIAL_TRADE_MAX_SLIPPAGE_BPS),
  coins: z.array(sellAllCoinSchema).min(1).max(SELL_ALL_MAX_COINS),
}).refine(({ coins, payout }) => {
  const types = new Set(coins.map((coin) => coin.coin_type));
  return types.size === coins.length && !types.has(SOCIAL_TRADE_BASE_COINS.sui) && !types.has(SOCIAL_TRADE_BASE_COINS[payout]);
});

/**
 * Why a coin stays: `no_market` nothing buys it, `price_moved` it now brings
 * less than the trader saw, `balance_changed` the wallet holds less of it,
 * `cannot_sell` its sale fails on Sui, `try_again` its price could not be read.
 */
export const SELL_ALL_REASONS = ["no_market", "price_moved", "balance_changed", "cannot_sell", "try_again"] as const;

const expiry = z.number().int().positive();

export const sellAllBuildSchema = z.object({
  sender: z.string().regex(SUI_OBJECT_ID_PATTERN),
  payout_type: socialCoinTypeSchema,
  sold: z.array(z.object({ coin_type: socialCoinTypeSchema, amount: socialPositiveAtomsSchema, expected_out: socialPositiveAtomsSchema })),
  /** The next transaction's coins: this one is full. */
  later: z.array(socialCoinTypeSchema),
  kept: z.array(z.object({ coin_type: socialCoinTypeSchema, reason: z.enum(SELL_ALL_REASONS) })),
  /** Null when no coin could be sold. */
  sale: z.object({
    expected_out: socialPositiveAtomsSchema,
    /** Checked on chain: the whole sale fails below it. */
    minimum_out: socialPositiveAtomsSchema,
    transaction: z.discriminatedUnion("payer", [
      z.object({ payer: z.literal("blast"), reservation_id: socialUuidSchema, transaction_bytes: z.string().min(1).max(200_000), expires_at_ms: expiry }),
      /** Blast's gas is unavailable and the wallet can pay its own. */
      z.object({ payer: z.literal("wallet"), transaction_kind_bytes: z.string().min(1).max(200_000), expires_at_ms: expiry }),
    ]),
  }).nullable(),
});

export type SellAllRequest = z.infer<typeof sellAllRequestSchema>;
export type SellAllCoin = SellAllRequest["coins"][number];
export type SellAllReason = (typeof SELL_ALL_REASONS)[number];
export type SellAllBuild = z.infer<typeof sellAllBuildSchema>;
