import { z } from "zod";

import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { APP_PERP_VENUES, appPerpMarketSchema } from "./app-perps.ts";

/**
 * `GET /api/social/app/trending`: coins and perps in one list, for the iPhone app. A page is 20 rows. Its order belongs to
 * one state of the list, named in every cursor, so no page repeats a row or leaves one out. The figures are of now.
 */
export const APP_TRENDING_PATH = "/api/social/app/trending";
export const APP_TRENDING_ROWS = 20;

/** The launchpads whose coins on a curve can be asked for with `ungraduated=blast,suipump`. Without it all are listed. */
export const APP_TRENDING_PADS = ["blast", "suipump", "popular", "perpsplexity"] as const;
export const appTrendingUngraduatedSchema = z.string().transform((text) => text.split(",")).pipe(z.array(z.enum(APP_TRENDING_PADS)).min(1).max(APP_TRENDING_PADS.length));
/** `<minute>.<launchpads>.<signature of the order>-<place>`. The app sends it back as it came. */
export const appTrendingCursorSchema = z.string().regex(/^[1-9]\d{6,8}\.(?:all|[0-3]{1,4})\.[0-9a-f]{24}-(?:0|[1-9]\d{0,2})$/).refine((cursor) => Number(cursor.split("-")[1]) % APP_TRENDING_ROWS === 0);

/** How many people traded it in 24 hours. Null while nobody counts them. */
const people = z.number().int().nonnegative().nullable();
const price = z.string().regex(/^\d+(?:\.\d+)?$/).nullable();
export const appTrendingItemSchema = z.discriminatedUnion("kind", [
  /** A launchpad's coin, with all fields of `/api/launchpad/market/pads/coins`. */
  z.looseObject({ kind: z.literal("coin"), launch_id: z.string().regex(SUI_OBJECT_ID_PATTERN), coin_type: z.string(), people_24h: people }),
  /** A coin of Blast's own list that no launchpad brought here: SUI, a Bitcoin, a dollar coin. It is never here without its price. */
  z.object({
    kind: z.literal("large_coin"), coin_type: z.string(), symbol: z.string(), name: z.string(), logo_url: z.url().nullable(),
    price_usd: price.unwrap(), price_at_ms: z.number().int().positive(), change_24h_bps: z.number().int().nullable(), people_24h: people,
  }),
  appPerpMarketSchema.pick({
    market_id: true, venue: true, symbol: true, name: true, logo_url: true, price_usd: true, stale: true, change_24h_bps: true, min_leverage: true, max_leverage: true, can_open: true, refusal: true,
  }).extend({
    kind: z.literal("perp"), people_24h: people,
    /** The last 24 hours, oldest first. Null while the venue's charts aren't there. */
    line: z.object({ from_ms: z.number().int().positive(), step_ms: z.number().int().positive(), prices_usd: z.array(price).min(2).max(33) }).nullable(),
  }),
]);
export type AppTrendingItem = Readonly<z.infer<typeof appTrendingItemSchema>>;

export const appTrendingSchema = z.object({
  /** The minute that this order was made for. */
  made_ms: z.number().int().positive(),
  items: z.array(appTrendingItemSchema).max(APP_TRENDING_ROWS),
  /** This page's own cursor: with it the same rows come again with new figures. */
  cursor: appTrendingCursorSchema,
  next_cursor: appTrendingCursorSchema.nullable(),
  /** The half that couldn't be read, for the order or for this page. */
  missing: z.array(z.enum(["coins", "perps"])),
  missing_venues: z.array(z.enum(APP_PERP_VENUES)),
  next_read_ms: z.number().int().positive(),
});
export type AppTrending = Readonly<z.infer<typeof appTrendingSchema>>;
