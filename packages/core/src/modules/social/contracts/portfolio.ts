import { z } from "zod";
import { SUI_TRANSACTION_DIGEST_PATTERN } from "@blast/core/lib/sui/digest.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { PORTFOLIO_COINS_PAGE_SIZE, PORTFOLIO_HISTORY_RANGES, PORTFOLIO_POSITION_STATUSES, PORTFOLIO_TREND_DAYS } from "./portfolio-terms.ts";

export * from "./portfolio-terms.ts";

/**
 * R3-32: a sale coin's cost basis for the account, and the P&L it answers
 * (`portfolio/cost-basis.ts`). Average cost, in USD at each acquisition's
 * event time, over the account's wallets as one holding; exact decimals.
 */
export type CostBasisFigures = Readonly<
  Pick<
    z.infer<typeof portfolioPositionSchema>,
    "basis_usd" | "basis_usd_exact" | "received_atoms" | "basis_complete" | "basis_unavailable_reason" | "pnl_usd" | "pnl_multiple"
  >
>;

/** The figures of a sale coin the account never acquired and does not hold (a position still in its presale). */
export const NO_COST_BASIS: CostBasisFigures = Object.freeze({
  basis_usd: null,
  basis_complete: true,
  pnl_usd: null,
  pnl_multiple: null,
});

/** An amount in atoms (decimal string) and its USD value (two places), null without a fresh price. */
export type PortfolioAmount = Readonly<z.infer<typeof portfolioAmountSchema>>;

/** One presale position, summed over the account's wallets in that presale. */
export type PortfolioPosition = Readonly<z.infer<typeof portfolioPositionSchema>>;

export type PortfolioTotals = Readonly<
  NonNullable<z.infer<typeof socialPortfolioSchema>["totals"]>
>;

/** A presale sale coin held, summed over the account's wallets. */
export type PortfolioCoin = Readonly<z.infer<typeof portfolioCoinSchema>>;

/** `href`: the paying sale's website (`https://…`, OA-21), or null for no link. */
export type PortfolioVesting = Readonly<
  NonNullable<z.infer<typeof socialPortfolioSchema>["vesting"]>
>;

/**
 * Committed values the quote still in presales; Claimable values remaining
 * token allocations and quote refunds. USDC counts at face value; other
 * assets need prices at most 120 s old. Each part is summed exactly and
 * rounded once to cents. Missing amounts or prices leave that part null.
 */
export type PortfolioCommitments = Readonly<
  NonNullable<z.infer<typeof socialPortfolioSchema>["commitments"]>
>;

/** One valued day: the account's portfolio in USD (two places) as the daily snapshot took it. */
export type PortfolioTrendPoint = Readonly<
  NonNullable<z.infer<typeof socialPortfolioSchema>["trend"]>["points"][number]
>;

/**
 * The gold card's 30-day line (OA-25 Q16). `points` holds the valued days
 * from the newest one back 30 days, oldest first, a skipped day left out;
 * empty until the account has a month of snapshots. `change_bps` is the
 * newest value over the one 30 days before, minus one, in basis points
 * (signed integer text); null with no points, or when the earlier value is
 * zero.
 */
export type PortfolioTrend = Readonly<NonNullable<z.infer<typeof socialPortfolioSchema>["trend"]>>;

/** No line: fewer than a month of daily snapshots. */
export const NO_PORTFOLIO_TREND: PortfolioTrend = Object.freeze({
  days: PORTFOLIO_TREND_DAYS,
  points: [],
  change_bps: null,
});

export type PortfolioHistory = Readonly<z.infer<typeof socialPortfolioHistorySchema>>;

/**
 * GET `/me/portfolio/coins?page=1&q=`: twenty positive holdings including cash.
 * Search is literal and case-insensitive across name, symbol and coin type, before pagination.
 * USD descending, unknown prices last, coin type breaks ties. USDC counts at face value.
 * Pages clamp to the last result page.
 * Verified account wallets only, private/no-store; unavailable reads return 503.
 */
export type PortfolioCoinPage = Readonly<z.infer<typeof portfolioCoinPageSchema>>;

/** Non-cash aggregate, independent of the displayed page; no chart series. */
export type PortfolioCoinSummary = Readonly<
  NonNullable<z.infer<typeof socialPortfolioSchema>["coin_summary"]>
>;

export type SocialPortfolio = Readonly<z.infer<typeof socialPortfolioSchema>>;

// Scoped metadata retains this document's definitions and descriptions during generation.
export const portfolioSchemaMetadata = z.registry<z.core.JSONSchemaMeta>();

export const portfolioAtomsSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/)
  .register(portfolioSchemaMetadata, { id: "atoms" });

export const portfolioUsdSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/)
  .register(portfolioSchemaMetadata, { id: "usd" });

export const portfolioBasisUsdSchema = z
  .xor([z.null(), portfolioUsdSchema])
  .register(portfolioSchemaMetadata, {
    description:
      "R3-32: USD paid for the bought part of the sale coin held now (average cost, at each acquisition's event time; a holder reward costs $0); the known part when basis_complete is false; null when nothing was acquired or nothing of it is known.",
    id: "basis_usd",
  });

export const portfolioBasisUsdExactSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/)
  .register(portfolioSchemaMetadata, {
    description: "basis_usd before rounding to cents, for a percent on a small cost; sent when asked and basis_complete.",
    id: "basis_usd_exact",
  });

export const portfolioReceivedAtomsSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/)
  .register(portfolioSchemaMetadata, {
    description:
      "With received=1, beside a complete basis: the part of the balance somebody sent (neither bought, claimed nor paid as a holder reward). The basis and the PnL are the rest's.",
    id: "received_atoms",
  });

export const portfolioBasisCompleteSchema = z.boolean().register(portfolioSchemaMetadata, {
  description:
    "R3-32: false when part of what is held came with no known price (an unpriced commit or trade; without received=1 also coins somebody sent: a transfer, an airdrop, a vesting claim), or the basis could not be read.",
  id: "basis_complete",
});

export const portfolioPnlUsdSchema = z
  .xor([z.null(), z.string().regex(/^-?(0|[1-9][0-9]*)\.[0-9]{2}$/)])
  .register(portfolioSchemaMetadata, {
    description:
      "R3-32: value - basis of the bought part at the coin's fresh price, signed; null when the basis is zero or unknown, or without a price.",
    id: "pnl_usd",
  });

export const portfolioPnlMultipleSchema = z
  .xor([z.null(), z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{4}$/)])
  .register(portfolioSchemaMetadata, {
    description: "R3-32: value / basis of the bought part, four places; null with pnl_usd.",
    id: "pnl_multiple",
  });

export const portfolioAmountSchema = z
  .strictObject({
    atoms: portfolioAtomsSchema,
    usd_subcent: z.number().gt(0).optional(),
    usd: z.xor([z.null(), portfolioUsdSchema]),
  })
  .register(portfolioSchemaMetadata, { id: "amount" });

const basisUnavailableReason = z.literal("missing_trade_classification").optional();

export const portfolioPositionSchema = z
  .strictObject({
    presale_id: z.string().regex(SUI_OBJECT_ID_PATTERN),
    symbol: z.string(),
    commitment: portfolioAtomsSchema,
    status: z.enum(PORTFOLIO_POSITION_STATUSES),
    claimed_tokens: z.xor([z.null(), portfolioAtomsSchema]),
    claimed_quote_refund: z.xor([z.null(), portfolioAtomsSchema]),
    quote_symbol: z.string(),
    quote_decimals: z
      .number()
      .min(0)
      .max(255)
      .refine(Number.isInteger)
      .register(portfolioSchemaMetadata, { type: "integer" }),
    sale_decimals: z
      .number()
      .min(0)
      .max(255)
      .refine(Number.isInteger)
      .register(portfolioSchemaMetadata, { type: "integer" }),
    basis_usd: portfolioBasisUsdSchema,
    basis_usd_exact: portfolioBasisUsdExactSchema.optional(),
    received_atoms: portfolioReceivedAtomsSchema.optional(),
    basis_complete: portfolioBasisCompleteSchema,
    basis_unavailable_reason: basisUnavailableReason,
    pnl_usd: portfolioPnlUsdSchema,
    pnl_multiple: portfolioPnlMultipleSchema,
  })
  .register(portfolioSchemaMetadata, { id: "position" });

export const portfolioCoinSchema = z
  .strictObject({
    coin_type: z.string().regex(/^0x[0-9a-f]+::[^:]+::[^:]+/),
    symbol: z.string(),
    name: z.string().nullable().optional(),
    decimals: z
      .number()
      .min(0)
      .max(255)
      .refine(Number.isInteger)
      .register(portfolioSchemaMetadata, { type: "integer" })
      .nullable()
      .optional(),
    icon_url: z.string().nullable().optional(),
    presale_id: z.string().nullable().optional(),
    post_quantum: z.string().regex(SUI_TRANSACTION_DIGEST_PATTERN).optional(),
    verified_team: z
      .boolean()
      .register(portfolioSchemaMetadata, {
        description: "R3-23: Blast checked who is behind the coin (social_sale_trust for a sale, social_coin_trust for a bonding-curve coin); sent only when true.",
      })
      .optional(),
    balance: z.string().regex(/^[1-9][0-9]*$/),
    value_usd: z.xor([z.null(), portfolioUsdSchema]),
    value_usd_exact: z
      .string()
      .regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/)
      .nullable()
      .optional(),
    basis_usd: portfolioBasisUsdSchema,
    basis_usd_exact: portfolioBasisUsdExactSchema.optional(),
    received_atoms: portfolioReceivedAtomsSchema.optional(),
    basis_complete: portfolioBasisCompleteSchema,
    basis_unavailable_reason: basisUnavailableReason,
    pnl_usd: portfolioPnlUsdSchema,
    pnl_multiple: portfolioPnlMultipleSchema,
  })
  .register(portfolioSchemaMetadata, { id: "coin" });

export const socialPortfolioSchema = z
  .strictObject({
    coin_summary: z
      .strictObject({
        value_usd: z.xor([z.null(), portfolioUsdSchema]),
        has_priced_holdings: z.boolean().optional(),
        known_value_usd: portfolioUsdSchema,
        known_value_usd_exact: z.number().gt(0).optional(),
        move_24h: z.strictObject({ usd: z.number(), pct: z.number() }).nullable().optional(),
        today: z.xor([
          z.null(),
          z.strictObject({
            usd: z.number(),
            pct: z.number(),
          }),
        ]),
      })
      .optional(),
    wallet_sync: z
      .strictObject({
        status: z.enum(["ready", "syncing", "stale"]),
        checkpoint: z
          .string()
          .regex(/^(0|[1-9][0-9]*)$/)
          .nullable(),
        as_of_ms: z
          .number()
          .min(0)
          .refine(Number.isInteger)
          .register(portfolioSchemaMetadata, { type: "integer" })
          .nullable(),
      })
      .optional(),
    balances: z.xor([
      z.null(),
      z.strictObject({
        sui: portfolioAmountSchema,
        usdc: portfolioAmountSchema,
      }),
    ]),
    positions: z.xor([z.null(), z.array(portfolioPositionSchema).readonly()]),
    commitments: z
      .xor([
        z.null(),
        z.strictObject({
          has_priced_holdings: z.boolean().optional(),
          committed_usd_subcent: z.number().gt(0).optional(),
          claimable_usd_subcent: z.number().gt(0).optional(),
          committed_usd: z.xor([z.null(), portfolioUsdSchema]),
          claimable_usd: z.xor([z.null(), portfolioUsdSchema]),
          known_committed_usd: portfolioUsdSchema
            .clone()
            .register(portfolioSchemaMetadata, {
              description:
                "Priced components when the committed category is incomplete; never a complete total.",
            })
            .optional(),
          known_claimable_usd: portfolioUsdSchema
            .clone()
            .register(portfolioSchemaMetadata, {
              description:
                "Priced components when the claimable category is incomplete, including independently priced refunds or tokens.",
            })
            .optional(),
        }),
      ])
      .register(portfolioSchemaMetadata, {
        description:
          "R3-40: the gold card's Committed and Claimable in dollars over every quote's positions (USDC at face value, SUI at its price at most 120 s old), summed exactly and rounded once to cents; a part null when a position in it cannot be valued. Null with positions.",
      }),
    coins: z
      .xor([z.null(), z.array(portfolioCoinSchema).readonly()])
      .register(portfolioSchemaMetadata, {
        description:
          "Presale sale coins with a positive balance in any of the account's wallets, summed, largest value first; value_usd null without a price at most 120 s old. Null (and listed) when it cannot be read.",
      }),
    vesting: z
      .xor([
        z.null(),
        z.strictObject({
          has_schedule: z.boolean(),
          href: z.xor([
            z.null(),
            z
              .string()
              .regex(/^(\/claims|\/portfolio\/vestings|https:\/\/[^\s\/?#@:]+(\/[^\s#]*)?)$/)
              .max(512),
          ]),
        }),
      ])
      .register(portfolioSchemaMetadata, {
        description:
          "The vesting entry includes presale allocations across linked wallets and utility schedules receiving or created by the authenticated active wallet. Owner href is /claims (older APIs send /portfolio/vestings). Public portfolios retain the paying sale website or null. Null (and listed) when the schedules cannot be read.",
      }),
    totals: z.xor([
      z.null(),
      z.strictObject({
        people: z
          .number()
          .min(0)
          .refine(Number.isInteger)
          .register(portfolioSchemaMetadata, { type: "integer" }),
        volume_usd: portfolioUsdSchema,
      }),
    ]),
    trend: z
      .xor([
        z.null(),
        z.strictObject({
          days: z.literal(30),
          points: z
            .array(
              z.strictObject({
                day: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
                value_usd: portfolioUsdSchema,
              }),
            )
            .max(31)
            .readonly(),
          change_bps: z.xor([z.null(), z.string().regex(/^(0|-?[1-9][0-9]*)$/)]),
        }),
      ])
      .register(portfolioSchemaMetadata, {
        description:
          "OA-25 Q16: the gold card's 30-day line from the account's daily portfolio-value snapshots. points: the valued days from the newest back 30 days, oldest first (a skipped day left out); empty until the newest valued day is today or yesterday (UTC) and the day 30 days before it is valued too. change_bps: newest / 30 days before - 1, in basis points, signed; null without points or when the earlier value is zero. On the public read (OA-10) the window starts at the UTC day the portfolio last became public. Null (and listed) when the snapshots cannot be read.",
      }),
    prices_as_of_ms: z.xor([
      z.null(),
      z
        .number()
        .min(0)
        .refine(Number.isInteger)
        .register(portfolioSchemaMetadata, { type: "integer" }),
    ]),
    unavailable: z
      .array(z.enum(["balances", "positions", "coins", "vesting", "totals", "trend"]))
      .refine((values) => new Set(values).size === values.length)
      .readonly()
      .register(portfolioSchemaMetadata, { uniqueItems: true }),
  })
  .register(portfolioSchemaMetadata, {
    title: "Owner-only portfolio",
    description:
      "GET /api/social/me/portfolio 200 (private, no-store): the caller's own balances, presale positions, sale coins held, vesting link and attribution totals, each position and coin with its cost basis and P&L (R3-32), and the gold card's 30-day trend (OA-25 Q16). A part is null exactly when it is listed in unavailable.",
  });

// Scoped metadata retains this document's definitions and descriptions during generation.
export const portfolioHistorySchemaMetadata = z.registry<z.core.JSONSchemaMeta>();

export const socialPortfolioHistorySchema = z
  .strictObject({
    range: z.enum(PORTFOLIO_HISTORY_RANGES),
    points: z
      .array(
        z.strictObject({
          day: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
          value_usd: z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/),
        }),
      )
      .max(400)
      .readonly(),
    change_bps: z.xor([z.null(), z.string().regex(/^(0|-?[1-9][0-9]*)$/)]),
  })
  .register(portfolioHistorySchemaMetadata, {
    title: "Portfolio history response",
    description:
      "Redesign gap 13 (contracts/portfolio.ts PortfolioHistory): one range of the portfolio chart from the daily snapshots (0097); empty points while the range is not covered.",
  });

/**
 * Paged holdings omit cost basis and can include a preferred coin with a zero balance.
 * `launch_id`: a Blast bonding-curve launch's id (its `/coin/<launch_id>` page, any lifecycle);
 * null for a presale token (it has `presale_id`) and for any coin Blast did not launch.
 */
export const portfolioCoinPageRowSchema = portfolioCoinSchema.omit({
  basis_usd: true,
  basis_usd_exact: true,
  received_atoms: true,
  basis_complete: true,
  basis_unavailable_reason: true,
  pnl_usd: true,
  pnl_multiple: true,
}).extend({ balance: portfolioAtomsSchema, launch_id: z.string().nullable().optional() });

export const portfolioCoinPageSchema = z.strictObject({
  coins: z.array(portfolioCoinPageRowSchema).readonly(),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  page_size: z.literal(PORTFOLIO_COINS_PAGE_SIZE),
  /** Whether linked wallets hold positive balances before search or visibility filters. */
  wallet_has_coins: z.boolean().optional(),
}).refine(({ coins, total, page, page_size }) =>
  page <= Math.max(1, Math.ceil(total / page_size))
  && coins.length === Math.min(page_size, Math.max(0, total - (page - 1) * page_size)));
