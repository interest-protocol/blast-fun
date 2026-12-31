import { exactAtoms, exactText } from "@blast/core/lib/exact-amount.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coinLabel } from "@blast/core/modules/social/contracts/financial-wire.ts";
import {
  PRICE_ALERT_PATH,
  PRICE_ALERT_PREFIX,
  PRICE_ALERTS_PATH,
  PRICE_ALERTS_SEEN_PATH,
  priceAlertPutSchema,
  priceAlertsSeenSchema,
  type PriceAlert,
  type PriceAlertPut,
  type PriceAlerts,
} from "@blast/core/modules/social/contracts/price-alerts.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import { followPathParameter } from "../follows/route.ts";
import { optionalSource } from "../optional-source.ts";
import { readSocialJsonWithSchema, type SocialRequestContext, type SocialRouteKit } from "../route-kit/route.ts";
import { markAlertsSeen, putAlert, readAlerts, removeAlert, type StoredAlert } from "./store.ts";
import { PRICE_ALERT_SAVE_MS, tradeSourceOf } from "./watch.ts";

/** A quiet coin is checked once a minute and that is written down once a minute, so a check is late from a few minutes on. */
const LATE_MS = 5 * PRICE_ALERT_SAVE_MS;

const ALERT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type PriceAlertRoutesDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The primary: an account reads its alerts right after setting them. */
  database: () => ReadableDatabase;
  /** The listed coins among some types, with where each trades. */
  coinsOf: (coinTypes: readonly string[]) => Promise<ReadonlyMap<string, ListedCoinMarket>>;
  now?: () => number;
}>;

/** How many coins a level is the worth of, from the moment it is set. Refuses a level that the coin's trades cannot be held against. */
function coinCountOf({ unit }: PriceAlertPut, { card, circulating }: ListedCoinMarket): string {
  if (unit === "price_quote") return "1";
  // blast-infra gives a finished sale's trades their dollar value, cut off at 18 decimals, and not the rate it used. A rate worked
  // out from that can be off by enough to miss a touch or make one up. Goes once these trades carry `usd` like all others.
  if (card.presale_id !== null) throw new SocialRouteError("price_alert_no_dollars");
  if (unit === "price_usd") return "1";
  const coins = exactAtoms(circulating, card.decimals);
  if (!coins?.n) throw new SocialRouteError("price_alert_no_supply");
  return exactText(coins);
}

function answerOf(alert: StoredAlert, coin: ListedCoinMarket | undefined): PriceAlert {
  const { coin_type, unit, direction, level, coin_count, alertId, armedMs, reachedMs, seen } = alert;
  // A coin that is no longer listed keeps its alert, so its owner can still remove it.
  const { symbol, name } = coin?.card ?? coinLabel({ coinType: coin_type, symbol: null, name: null });
  return {
    alert_id: alertId,
    coin: { coin_type, presale_id: coin?.card.presale_id ?? null, symbol, name, icon_url: coin?.card.icon_url ?? null },
    unit, direction, level, coin_count, armed_ms: armedMs, reached_ms: reachedMs, seen,
  };
}

const newestFirst = (left: StoredAlert, right: StoredAlert) => (right.reachedMs ?? right.armedMs) - (left.reachedMs ?? left.armedMs);

function noContent(context: SocialRequestContext): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store", "X-Request-ID": context.requestId } });
}

/** The price alert routes (contract in `contracts/price-alerts.ts`). Private to the account. */
export function createPriceAlertRoutes({ kit, database, coinsOf, now = Date.now }: PriceAlertRoutesDependencies) {
  const spec = (name: string, bucket: "social_read" | "social_price_alert") =>
    ({ name, auth: "account", account: "required", bucket, cache: "private" }) as const;
  const alertIdOf = (request: Request) => followPathParameter(request, PRICE_ALERT_PREFIX, ALERT_ID, "alert_id");

  return Object.freeze({
    list: kit.route(spec(`GET ${PRICE_ALERTS_PATH}`, "social_read"), async (context) => {
      const nowMs = now();
      const alerts = await readAlerts(database(), context.account!.account_id, nowMs);
      const coins = alerts.length
        ? await optionalSource("price_alert_coins", () => coinsOf([...new Set(alerts.map((alert) => alert.coin_type))]), new Map<string, ListedCoinMarket>())
        : new Map<string, ListedCoinMarket>();
      return context.json({
        alerts: alerts.toSorted(newestFirst).map((alert) => answerOf(alert, coins.get(alert.coin_type))),
        up_to_date: alerts.every(({ reachedMs, checkedMs }) => reachedMs !== null || nowMs - checkedMs <= LATE_MS),
      } satisfies PriceAlerts);
    }),
    put: kit.route(spec(`PUT ${PRICE_ALERT_PATH}`, "social_price_alert"), async (context) => {
      const alertId = alertIdOf(context.request);
      const put = await readSocialJsonWithSchema(context.request, priceAlertPutSchema);
      const coin = (await coinsOf([put.coin_type])).get(put.coin_type);
      if (!coin || !tradeSourceOf(coin)) throw new SocialRouteError("not_found");
      const alert = await context.transaction((social) => putAlert(social, context.account!.account_id, alertId, put, () => coinCountOf(put, coin), now()), { label: "social.price_alert" });
      return context.json(answerOf(alert, coin));
    }),
    remove: kit.route(spec(`DELETE ${PRICE_ALERT_PATH}`, "social_price_alert"), async (context) => {
      const alertId = alertIdOf(context.request);
      await context.transaction((social) => removeAlert(social, context.account!.account_id, alertId), { label: "social.price_alert_remove" });
      return noContent(context);
    }),
    seen: kit.route(spec(`POST ${PRICE_ALERTS_SEEN_PATH}`, "social_price_alert"), async (context) => {
      const body = await readSocialJsonWithSchema(context.request, priceAlertsSeenSchema);
      await context.transaction((social) => markAlertsSeen(social, context.account!.account_id, body.alerts, now()), { label: "social.price_alert_seen" });
      return noContent(context);
    }),
  });
}
