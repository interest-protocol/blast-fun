import { SUI_TRANSACTION_DIGEST_PATTERN } from "@blast/core/lib/sui/digest.ts";
import { socialCoinTypeSchema, socialPositiveAtomsSchema } from "./primitives.ts";
import { financialAddressSchema, financialUuidSchema, financialRequestIdSchema, financialAtomsSchema, financialPositiveAtomsSchema, financialDigestSchema, financialBase64Schema, financialCoinTypeSchema, financialDecimalSchema, financialIconUrlSchema, financialUsdSchema, financialIntegerSchema, financialTextSchema, type FinancialReadonly } from "./financial-wire.ts";
import { z } from "zod";
import { SOCIAL_TRADE_MIN_SLIPPAGE_BPS, SOCIAL_TRADE_MAX_SLIPPAGE_BPS } from "./trade-slippage.ts";
import { SOCIAL_TRADE_FAILURES, SOCIAL_TRADE_IMPACT_UNAVAILABLE, SOCIAL_TRADE_OFFER_REFUSALS, SOCIAL_TRADE_SIDES, SOCIAL_TRADE_STATUSES, SOCIAL_TRADE_UNAVAILABLE_REASONS, hasOneQuoteAmount, tradeSideMatchesCoins } from "./trades-terms.ts";

export * from "./trades-terms.ts";

/**
 * The closed request body. Exactly one of `amount_in` (sell exactly this
 * much) and `amount_out` (get at least about this much; quoted as the exact
 * input that buys it) is present; `slippage_bps` defaults to 50.
 */
export const socialTradeQuoteRequestSchema = z
  .strictObject({
    in_coin: financialCoinTypeSchema,
    out_coin: financialCoinTypeSchema,
    side: z.enum(SOCIAL_TRADE_SIDES),
    amount_in: financialPositiveAtomsSchema.optional(),
    amount_out: financialPositiveAtomsSchema.optional(),
    slippage_bps: financialIntegerSchema
      .min(1)
      .max(500)
      .meta({ type: "integer" })
      .optional(),
  })
  .refine(hasOneQuoteAmount)
  .meta({
    title: "Quote a trade",
    description:
      "POST /api/social/trades/quote: the coins, the side and exactly one amount in atoms (amount_in: sell exactly this; amount_out: get about this, quoted as the exact input that buys it), and an optional slippage (default 50 bps).",
  });

export type SocialTradeQuoteRequest = FinancialReadonly<
  z.infer<typeof socialTradeQuoteRequestSchema>
>;

/** One pool along the route, in the order the swap crosses it. Split routes list each leg. */
export const socialTradeHopSchema = z.strictObject({
  pool_id: financialAddressSchema,
  venue: z.string().regex(/^[a-z0-9_]{1,32}$/),
  in_coin: financialCoinTypeSchema,
  out_coin: financialCoinTypeSchema,
  amount_in: financialAtomsSchema,
  amount_out: financialAtomsSchema,
});

export type SocialTradeHop = FinancialReadonly<
  z.infer<typeof socialTradeHopSchema>
>;

/** The wallet balance that actually prevented preparation, in coin atoms. */
export const socialTradeBalanceFailureSchema = z.strictObject({
  reason: z.enum(["input", "gas"]),
  coin_type: financialTextSchema({ minLength: 8, maxLength: 512 }),
  required_atoms: financialAtomsSchema,
  available_atoms: financialAtomsSchema,
});

export type SocialTradeBalanceFailure = FinancialReadonly<
  z.infer<typeof socialTradeBalanceFailureSchema>
>;

/** Who pays the network fee of the executed trade, and the gate's words for it. */
export const socialTradeNetworkFeeSchema = z.strictObject({
  payer: z.enum(["blast", "wallet"]),
  label: z.enum(["Paid by Blast", "Paid from your SUI"]),
  estimate_mist: financialAtomsSchema.nullable(),
});

export type SocialTradeNetworkFee = FinancialReadonly<
  z.infer<typeof socialTradeNetworkFeeSchema>
>;

export const socialTradeQuoteSchema = z
  .strictObject({
    balance_failure: socialTradeBalanceFailureSchema.nullable().optional(),
    quote_id: z
      .string()
      .regex(/^q1\.[A-Za-z0-9_-]{16,2997}$/)
      .nullable(),
    expires_at_ms: financialIntegerSchema
      .min(0)
      .meta({ type: "integer" })
      .nullable(),
    quoted_at_ms: financialIntegerSchema.min(0).meta({ type: "integer" }),
    side: z.enum(SOCIAL_TRADE_SIDES),
    in_coin: financialCoinTypeSchema,
    out_coin: financialCoinTypeSchema,
    amount_in: financialAtomsSchema.nullable(),
    amount_out: financialAtomsSchema.nullable(),
    min_out: financialAtomsSchema.nullable(),
    slippage_bps: financialIntegerSchema
      .min(1)
      .max(500)
      .meta({ type: "integer" }),
    price_impact_bps: financialIntegerSchema
      .min(0)
      .max(10000)
      .meta({ type: "integer" })
      .nullable()
      .describe(
        "The aggregator's deviation from its market price net of the route's fees; where it has none (a Blast sale coin), for a dry-run quote, 1 - (amount_out/amount_in) / (reference out/reference in) from a second dry run of the same route at a reference size (OA-29), rounded half up. Otherwise null: price_impact_unavailable says why, or the quote is unavailable.",
      ),
    price_impact_unavailable: z
      .enum(SOCIAL_TRADE_IMPACT_UNAVAILABLE)
      .nullable()
      .describe(
        "Why price_impact_bps is null (OA-29): no_dry_run (the quote was not dry-run, so there is no reference run), too_small (a reference above rounding would be more than a tenth of the trade), reference_failed (the reference dry run did not execute or an output could not be read). Null when the impact is set and when the quote is unavailable.",
      ),
    fee_bps: financialIntegerSchema
      .min(0)
      .max(10000)
      .meta({ type: "integer" })
      .nullable(),
    fee_amount: financialAtomsSchema.nullable(),
    blast_fee_bps: financialIntegerSchema
      .min(0)
      .max(1000)
      .meta({ type: "integer" })
      .nullable()
      .describe(
        "Blast's app fee in basis points of the swap's output (BLAST_TRADE_FEE_BPS), taken from the output coin inside the swap; amount_out and min_out are net of it. 0 when Blast charges none; null only with unavailable_reason.",
      ),
    blast_fee_amount: financialAtomsSchema
      .nullable()
      .describe(
        "Blast's fee in atoms of out_coin at the quoted fill; null only with unavailable_reason.",
      ),
    route: z.array(socialTradeHopSchema).max(8),
    route_label: financialTextSchema({
      minLength: 1,
      maxLength: 300,
    }).nullable(),
    price_per_out: financialDecimalSchema.nullable(),
    amount_in_usd: financialUsdSchema.nullable(),
    amount_out_usd: financialUsdSchema.nullable(),
    network_fee: z.xor([z.null(), socialTradeNetworkFeeSchema]),
    dry_run: z.enum(["passed", "not_run"]),
    offer_refused: z.enum(SOCIAL_TRADE_OFFER_REFUSALS).nullable(),
    unavailable_reason: z.enum(SOCIAL_TRADE_UNAVAILABLE_REASONS).nullable(),
  })
  .meta({
    title: "A trade quote",
    description:
      "POST /api/social/trades/quote 200 (private, no-store): the Cetus aggregator's route and its numbers in atoms (a sale coin's price impact from a second dry run of that route at a reference size, OA-29); quote_id only when the route was dry-run from the caller's own Blast wallet (R3-31 executes it within 20 s); unavailable_reason with no numbers when there is no quote.",
  });

export type SocialTradeQuote = FinancialReadonly<
  z.infer<typeof socialTradeQuoteSchema>
>;

export const socialTradeRequestSchema = z
  .strictObject({
    quote_id: z.string().regex(/^q1\.[A-Za-z0-9_-]{16,2997}$/),
    amount_in: financialPositiveAtomsSchema,
    min_out: financialAtomsSchema,
    idempotency_key: financialRequestIdSchema,
    accept_fee: z.boolean().optional(),
    max_fee_mist: financialPositiveAtomsSchema.optional(),
  })
  .meta({
    title: "Build a trade",
    description:
      "POST /api/social/trades: an offered quote's id with its own amount_in and min_out (which must match it), the client's key for this trade (a UUID v4, resent on every retry), accept_fee to pay the network fee from the wallet when Blast will not sponsor it, and max_fee_mist, the most that fee may cost.",
  });

export type SocialTradeRequest = FinancialReadonly<
  z.infer<typeof socialTradeRequestSchema>
>;

export const socialTradeSchema = z
  .strictObject({
    balance_failure: socialTradeBalanceFailureSchema.nullable().optional(),
    trade_id: financialUuidSchema,
    status: z.enum(SOCIAL_TRADE_STATUSES),
    side: z.enum(SOCIAL_TRADE_SIDES),
    in_coin: financialCoinTypeSchema,
    out_coin: financialCoinTypeSchema,
    amount_in: financialAtomsSchema,
    amount_out: financialAtomsSchema,
    min_out: financialAtomsSchema,
    amount_out_filled: financialAtomsSchema.nullable(),
    route_label: financialTextSchema({
      minLength: 1,
      maxLength: 300,
    }).nullable(),
    network_fee: z.xor([
      z.null(),
      socialTradeNetworkFeeSchema.omit({ estimate_mist: true }),
    ]),
    reservation_id: financialUuidSchema.nullable(),
    transaction_bytes: financialBase64Schema.nullable(),
    digest: financialDigestSchema.nullable(),
    expires_at_ms: financialIntegerSchema
      .min(0)
      .meta({ type: "integer" })
      .nullable(),
    failure_code: z.enum(SOCIAL_TRADE_FAILURES).nullable(),
    created_at_ms: financialIntegerSchema.min(0).meta({ type: "integer" }),
    settled_at_ms: financialIntegerSchema
      .min(0)
      .meta({ type: "integer" })
      .nullable(),
  })
  .meta({
    title: "A trade",
    description:
      "POST /api/social/trades (201 built or refused, 200 a replay) and POST /api/social/trades/{trade_id}/settle (200): the trade, the bytes its wallet signs while built, and how it ended (private, no-store).",
  });

export type SocialTrade = FinancialReadonly<z.infer<typeof socialTradeSchema>>;

/** Coin metadata accepted by trading; the quote determines liquidity. */
export const socialTradeCoinSchema = z.strictObject({
  coin_type: financialCoinTypeSchema,
  symbol: financialTextSchema({ minLength: 1, maxLength: 64 }),
  name: financialTextSchema({ minLength: 1, maxLength: 128 }),
  decimals: financialIntegerSchema.min(0).max(255).meta({ type: "integer" }),
  icon_url: financialIconUrlSchema.nullable(),
  usd_price: financialDecimalSchema.nullable(),
  presale_id: financialAddressSchema.nullable(),
  launch_id: financialAddressSchema
    .describe("Original Blast launch ID, when requested.")
    .optional(),
  in_presale: z
    .boolean()
    .describe("True for an open presale, purchased through the commit flow. False for one that has not opened yet or is over: its coin has no market. Left out for every coin that can trade.")
    .optional(),
  quote_symbol: financialTextSchema({ minLength: 1, maxLength: 64 }).optional(),
  quote_type: financialCoinTypeSchema.optional(),
  post_quantum: z.string().regex(SUI_TRANSACTION_DIGEST_PATTERN).optional(),
  verified_team: z
    .boolean()
    .describe("R3-23: Blast checked who is behind the coin (social_sale_trust for a sale, social_coin_trust for a curve coin); sent only when true.")
    .optional(),
});

export type SocialTradeCoin = FinancialReadonly<
  z.infer<typeof socialTradeCoinSchema>
>;

export const socialTradeCoinPageSchema = z
  .strictObject({
    coins: z.array(socialTradeCoinSchema).max(50),
    next_cursor: financialTextSchema({ maxLength: 600 }).nullable(),
  })
  .meta({
    title: "Trading coin metadata",
    description:
      "GET /api/social/trades/coins 200 (public, CDN-cached): one keyset page of Blast sale coins, with optional curve matches, or an exact canonical coin lookup including base and indexed wallet coins. A price is optional; liquidity is resolved by quoting.",
  });

export type SocialTradeCoinPage = FinancialReadonly<
  z.infer<typeof socialTradeCoinPageSchema>
>;

/** Execution preserves the route's SDK/u64 checks and null-as-default slippage. */
export const socialTradeQuoteInputSchema = z
  .object({
    ...socialTradeQuoteRequestSchema.shape,
    in_coin: socialCoinTypeSchema,
    out_coin: socialCoinTypeSchema,
    amount_in: socialPositiveAtomsSchema.optional(),
    amount_out: socialPositiveAtomsSchema.optional(),
    slippage_bps: z
      .number()
      .int()
      .min(SOCIAL_TRADE_MIN_SLIPPAGE_BPS)
      .max(SOCIAL_TRADE_MAX_SLIPPAGE_BPS)
      .nullish(),
  })
  .refine(hasOneQuoteAmount)
  .refine(tradeSideMatchesCoins);

/** Quote-token authenticity and amount matching still run after this structural parse. */
export const socialTradeInputSchema = socialTradeRequestSchema.extend({
  quote_id: z.string().max(3000),
  amount_in: financialAtomsSchema,
});

/** The signing verifier owns byte decoding and its specific no-sign refusal. */
export const socialTradeResponseSchema = socialTradeSchema.extend({
  transaction_bytes: z.string().nullable(),
});
