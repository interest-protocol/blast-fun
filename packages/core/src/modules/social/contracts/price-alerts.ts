import { z } from "zod";

import type { RoutePath } from "@blast/core/modules/backend-api/route-path.ts";
import { socialCoinTypeSchema, socialCountSchema, socialRequestIdSchema } from "./primitives.ts";

/**
 * Price alerts: a line on a coin's chart that tells its owner when the price reaches it, inside Blast only (Jose, 2026-12-30).
 *
 * An alert goes off on a trade, at that trade's price and its own dollar rate. When a level in dollars is passed only because
 * the quote coin's dollar price moved, the alert waits for the next trade: its line can sit on the other side of the price
 * for a while, and a page must not call it reached before `reached_ms` says so.
 *
 * The API reads the trades of a coin with a waiting alert within seconds of them, whether Blast is open or not. A single
 * trade that touched the level counts, and one from while Blast was closed is in the list on the next visit. A page reads
 * once on load and on return, then every 30 s while it is visible and an alert waits. When its own chart sees a trade
 * cross a line it reads again some 6 s later.
 *
 * The page makes the id, so `PUT` both creates and moves: other values restart the check from now, also for an alert
 * that was reached, and the same values again change nothing.
 */
export const PRICE_ALERTS_PATH = "/api/social/me/price-alerts" satisfies RoutePath;
export const PRICE_ALERTS_SEEN_PATH = "/api/social/me/price-alerts/seen" satisfies RoutePath;
export const PRICE_ALERT_PREFIX = "/api/social/me/price-alerts/";
export const PRICE_ALERT_PATH = "/api/social/me/price-alerts/:alert_id" satisfies RoutePath;

/** Alerts one account can have waiting at a time. */
export const PRICE_ALERT_LIMIT = 50;
/** Reached alerts are listed until a page showed them and at least this long, the newest `PRICE_ALERT_REACHED_MAX` of them. */
export const PRICE_ALERT_REACHED_DAYS = 30;
export const PRICE_ALERT_REACHED_MAX = 50;

/** What the chart's scale shows: the market cap or one coin's price in dollars, or one coin's price in the coin it trades in. */
export const priceAlertUnitSchema = z.enum(["market_cap_usd", "price_usd", "price_quote"]);
export type PriceAlertUnit = z.infer<typeof priceAlertUnitSchema>;

/** `above` waits for the price to rise to the level, `below` for it to fall there. */
export const priceAlertDirectionSchema = z.enum(["above", "below"]);

/** A positive decimal in the alert's unit, in plain digits. */
export const priceAlertLevelSchema = z.string().regex(/^(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,24})?$/).regex(/[1-9]/);

export const priceAlertPutSchema = z.strictObject({
  coin_type: socialCoinTypeSchema,
  unit: priceAlertUnitSchema,
  direction: priceAlertDirectionSchema,
  level: priceAlertLevelSchema,
});
export type PriceAlertPut = Readonly<z.infer<typeof priceAlertPutSchema>>;

export const priceAlertSchema = z.object({
  alert_id: socialRequestIdSchema,
  coin: z.object({
    coin_type: socialCoinTypeSchema,
    presale_id: z.string().nullable(),
    symbol: z.string(),
    name: z.string(),
    icon_url: z.string().nullable(),
  }),
  unit: priceAlertUnitSchema,
  direction: priceAlertDirectionSchema,
  level: priceAlertLevelSchema,
  /** When it was set or last moved. Only prices from then on count. */
  armed_ms: socialCountSchema,
  /** The time of the first trade that reached the level; null while it waits. */
  reached_ms: socialCountSchema.nullable(),
  /** A page showed that it was reached (`PRICE_ALERTS_SEEN_PATH`), so no other tab or device announces it again. */
  seen: z.boolean(),
});
export type PriceAlert = Readonly<z.infer<typeof priceAlertSchema>>;

export const priceAlertsSchema = z.object({
  /** Newest first, by when each was reached, else set. */
  alerts: z.array(priceAlertSchema),
  /** False while a waiting alert's coin was not checked for some minutes: a crossing shows later than usual. Read on at the usual pace. */
  up_to_date: z.boolean(),
});
export type PriceAlerts = Readonly<z.infer<typeof priceAlertsSchema>>;

/**
 * The crossings a page showed, each with its `reached_ms`: an alert that was moved and reached again since is another
 * crossing, which this leaves unseen.
 */
export const priceAlertsSeenSchema = z.strictObject({
  alerts: z.array(z.strictObject({ alert_id: socialRequestIdSchema, reached_ms: socialCountSchema })).min(1).max(PRICE_ALERT_REACHED_MAX),
});
export type PriceAlertsSeen = Readonly<z.infer<typeof priceAlertsSeenSchema>>;

export function priceAlertPath(alertId: string): string {
  return `${PRICE_ALERT_PREFIX}${alertId}`;
}
