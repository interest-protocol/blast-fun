import { z } from "zod";

import { SOCIAL_HOME_TRADERS_PATH } from "./home.ts";
import { feedItemAccountActorSchema } from "./items.ts";

/** How many traders the answer names. */
export const WEEK_TRADERS_MAX = 20;

/**
 * `GET /api/social/home/traders?window=7d`: the accounts that share their portfolio, traded in the last seven days and
 * made money in them, the most first. `pnl_usd` is what they made in those days, sold and still held together, by the
 * profile's own 7-day rule; an account it isn't fully known for is not named. `as_of_ms` is when it was worked out, at
 * most fifteen minutes ago. A server without it answers 400.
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

export const WEEK_TRADERS_PATH = `${SOCIAL_HOME_TRADERS_PATH}?window=7d`;
