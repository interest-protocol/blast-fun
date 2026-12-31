import { z } from "zod";

import { feedItemAccountActorSchema } from "./items.ts";

/** How many traders the answer names. */
export const WEEK_TRADERS_MAX = 20;

/**
 * `GET /api/social/home/traders/week`, for one reader, signed in or not, private and never cached: the accounts that
 * share their portfolio, traded in the last seven days and made money in them, the most first. `pnl_usd` is what they
 * made in those days, sold and still held together, by the profile's own 7-day rule; an account it isn't fully known for
 * is not named, nor one that has blocked the reader or that the reader has blocked. `as_of_ms` is when it was worked
 * out, at most fifteen minutes ago; who shares is asked every time.
 */
export const weekTradersSchema = z.object({
  window: z.literal("7d"),
  as_of_ms: z.number().int().nonnegative(),
  traders: z.array(z.object({
    actor: feedItemAccountActorSchema,
    followers: z.number().int().nonnegative(),
    pnl_usd: z.string().regex(/^\d+\.\d{2}$/),
  })).max(WEEK_TRADERS_MAX),
});
export type WeekTraders = Readonly<z.infer<typeof weekTradersSchema>>;

export const WEEK_TRADERS_PATH = "/api/social/home/traders/week";
export const WEEK_TRADERS_ROUTE = `GET ${WEEK_TRADERS_PATH}`;
