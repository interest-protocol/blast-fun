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
 * Every alert waits for one fixed price, also one on a market cap: that cap divided by the coins in circulation at the moment
 * it was set or moved (`coin_count`). Burns and unlocks since then change the market cap at that price, not the price. So a
 * page draws the line at `level / coin_count`, which on a market cap scale is that price times the coins the chart uses. While
 * nothing was burned or unlocked, that is `level` itself.
 *
 * `price_quote` counts in the coin that this coin trades in, which `coin.quote_symbol` names: SUI for most, USDC for some. A
 * price in USDC is not a price in dollars, and a page must name the coin. Only coins that Blast launched or sold take it. The
 * others answer `price_alert_dollars_only`, because the pool that their chart shows can be changed for one with another coin.
 *
 * Coins of a finished sale take only `price_quote` for now, because their trades do not say their exact dollar rate: the other
 * units answer `price_alert_no_dollars`. For a market cap the coins in circulation are read anew when it is set. It answers
 * `price_alert_no_supply` when they cannot be told as of the last half minute.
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

/** Alerts one account can have at a time that wait or that no page has shown since they were reached (`price_alert_limit`). */
export const PRICE_ALERT_LIMIT = 50;
/**
 * Alerts that everyone together can have waiting on one coin (`price_alert_coin_limit`). It keeps a check of the coin small:
 * that holds up to 4,000 trades in pages of 200 against all of them, which takes about a million comparisons at worst.
 */
export const PRICE_ALERT_COIN_LIMIT = 5_000;
/**
 * Coins that everyone's alerts together can wait on, or a few more when several are set at once (`price_alert_coins_limit`). One process reads them all. With this many
 * that all trade all the time it still catches up with a very busy one after it stood still, as measured in PR #1893.
 */
export const PRICE_ALERT_COINS_LIMIT = 300;
/** Every reached alert is listed until a page showed it, and since then this long, the newest `PRICE_ALERT_REACHED_MAX` of those. */
export const PRICE_ALERT_REACHED_DAYS = 30;
export const PRICE_ALERT_REACHED_MAX = 50;

/** What the chart's scale shows: the market cap or one coin's price in dollars, or one coin's price in the coin it trades in (`coin.quote_symbol`). */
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
    /** The coin it trades in, which a `price_quote` level counts in. Null while its market is not known. */
    quote_type: socialCoinTypeSchema.nullable(),
    quote_symbol: z.string().nullable(),
  }),
  unit: priceAlertUnitSchema,
  direction: priceAlertDirectionSchema,
  level: priceAlertLevelSchema,
  /** The coins that `level` is the worth of: "1" for a price, and for a market cap those in circulation when it was set. A positive decimal. */
  coin_count: z.string().regex(/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/).regex(/[1-9]/),
  /** When it was set or last moved. Only prices from then on count. */
  armed_ms: socialCountSchema,
  /** The time of the first trade that reached the level; null while it waits. */
  reached_ms: socialCountSchema.nullable(),
  /** New each time it is set or moved: with `alert_id` it names the crossing, for `PRICE_ALERTS_SEEN_PATH`. */
  set_no: z.string().regex(/^[1-9][0-9]{0,17}$/),
  /**
   * It may have been missed. While it waits: some trades since it was set cannot be read, or were archived before Blast read
   * them. They are asked for again, and this goes away once they were read. Once it was reached: some from before `reached_ms`
   * were not read by then, so it may have been earlier. Setting it to another level starts it anew.
   */
  trades_lost: z.boolean(),
  /** A page showed that it was reached (`PRICE_ALERTS_SEEN_PATH`), so no other tab or device announces it again. */
  seen: z.boolean(),
});
export type PriceAlert = Readonly<z.infer<typeof priceAlertSchema>>;

export const priceAlertsSchema = z.object({
  /** Newest first, by when each was reached, else set. */
  alerts: z.array(priceAlertSchema),
  /** False while the last minutes of a waiting alert's coin, or some before them, are still to be read: a crossing shows later than usual. Read on at the usual pace. */
  up_to_date: z.boolean(),
});
export type PriceAlerts = Readonly<z.infer<typeof priceAlertsSchema>>;

/** The crossings a page showed, each with its `set_no`: an alert that was set again since has another crossing, which this leaves unseen. */
export const priceAlertsSeenSchema = z.strictObject({
  alerts: z.array(z.strictObject({ alert_id: socialRequestIdSchema, set_no: priceAlertSchema.shape.set_no })).min(1).max(PRICE_ALERT_REACHED_MAX),
});
export type PriceAlertsSeen = Readonly<z.infer<typeof priceAlertsSeenSchema>>;

export function priceAlertPath(alertId: string): string {
  return `${PRICE_ALERT_PREFIX}${alertId}`;
}
