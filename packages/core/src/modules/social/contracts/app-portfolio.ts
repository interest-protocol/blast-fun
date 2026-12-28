import { z } from "zod";

import { portfolioCoinPageRowSchema, PORTFOLIO_COINS_PAGE_SIZE, socialPortfolioSchema } from "./portfolio.ts";

/**
 * What the iPhone app may ask of `GET /api/social/me/portfolio/coins` on top of the page, in one call:
 * `with=sync,move,days`. The website asks for none of it, and its answer has none of these fields.
 *
 * - `sync`: `wallet_sync` as the summary has it, from the statement that reads the balances.
 * - `move`: `move_24h`, what the wallets' coins, SUI and USDC did in 24 hours, whatever the page or the search shows.
 *   USDC, and a coin with no price a day ago, count as unchanged. Null when it can't be told.
 * - `days`: on each coin `change_24h_bps` and `points` as `/api/social/prices?points=24` gives them.
 *
 * The coins never wait long for `move` and `days`: one that fails or is late is null and named in `unavailable`.
 */
export const PORTFOLIO_COIN_EXTRAS = ["sync", "move", "days"] as const;
export type PortfolioCoinExtra = (typeof PORTFOLIO_COIN_EXTRAS)[number];
export const PORTFOLIO_COINS_WITH_PARAM = "with";
export const PORTFOLIO_COINS_DAY_POINTS = 24;

const move = z.strictObject({ usd: z.number(), pct: z.number() });

export const appPortfolioCoinPageSchema = z.strictObject({
  coins: z.array(portfolioCoinPageRowSchema.extend({
    /** Of a tiny price it can be larger than a safe integer, which `int()` refuses. */
    change_24h_bps: z.number().refine(Number.isInteger).nullable().optional(),
    points: z.array(z.tuple([z.number(), z.string()])).readonly().nullable().optional(),
  })).readonly(),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  page_size: z.literal(PORTFOLIO_COINS_PAGE_SIZE),
  wallet_has_coins: z.boolean().optional(),
  wallet_sync: socialPortfolioSchema.shape.wallet_sync.optional(),
  move_24h: move.nullable().optional(),
  /** Only what was asked for and could not be read in time. */
  unavailable: z.array(z.enum(["move", "days"])).readonly().optional(),
});
export type AppPortfolioCoinPage = Readonly<z.infer<typeof appPortfolioCoinPageSchema>>;
