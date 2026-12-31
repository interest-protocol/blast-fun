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
import { isAlertSet, markAlertsSeen, putAlert, readAlerts, removeAlert, type StoredAlert } from "./store.ts";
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
  /** The atoms of a coin in circulation now, from no earlier answer. Null when that cannot be told. */
  circulatingNow: (coin: ListedCoinMarket) => Promise<string | null>;
  now?: () => number;
}>;

/** Refuses a level that the coin's trades cannot be held against. */
function requireUnit({ unit }: PriceAlertPut, { card }: ListedCoinMarket): void {
  // blast-infra gives a finished sale's trades their dollar value, cut off at 18 decimals, and not the rate it used. A rate worked
  // out from that can be off by enough to miss a touch or make one up. Goes once these trades carry `usd` like all others.
  if (unit !== "price_quote" && card.presale_id !== null) throw new SocialRouteError("price_alert_no_dollars");
}

/** Whether a level counts in another coin than the one its coin trades in now, so no trade reaches it. */
const isQuoteChanged = ({ quoteType, reachedMs }: StoredAlert, coin: ListedCoinMarket | undefined) => reachedMs === null && quoteType !== null && coin !== undefined && coin.quote.coinType !== quoteType;

function answerOf(alert: StoredAlert, coin: ListedCoinMarket | undefined): PriceAlert {
  const { coin_type, unit, direction, level, coin_count, alertId, armedMs, reachedMs, tradesLost, setNo, seen } = alert;
  // A coin that is no longer listed keeps its alert, so its owner can still remove it.
  const { symbol, name } = coin?.card ?? coinLabel({ coinType: coin_type, symbol: null, name: null });
  return {
    alert_id: alertId,
    coin: { coin_type, presale_id: coin?.card.presale_id ?? null, symbol, name, icon_url: coin?.card.icon_url ?? null, quote_type: coin?.quote.coinType ?? null, quote_symbol: coin?.quote.symbol ?? null },
    unit, direction, level, coin_count, armed_ms: armedMs, reached_ms: reachedMs, set_no: setNo, trades_lost: tradesLost, quote_changed: isQuoteChanged(alert, coin), seen,
  };
}

const newestFirst = (left: StoredAlert, right: StoredAlert) => (right.reachedMs ?? right.armedMs) - (left.reachedMs ?? left.armedMs);

function noContent(context: SocialRequestContext): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store", "X-Request-ID": context.requestId } });
}

/** The price alert routes (contract in `contracts/price-alerts.ts`). Private to the account. */
export function createPriceAlertRoutes({ kit, database, coinsOf, circulatingNow, now = Date.now }: PriceAlertRoutesDependencies) {
  const spec = (name: string, bucket: "social_read" | "social_price_alert") =>
    ({ name, auth: "account", account: "required", bucket, cache: "private" }) as const;
  /** How many coins a level is the worth of from now on. Null for a market cap that is unknown, or that the alert has already. */
  const coinCountOf = async (accountId: string, alertId: string, put: PriceAlertPut, coin: ListedCoinMarket): Promise<string | null> => {
    if (put.unit !== "market_cap_usd") return "1";
    // Set like this already, it keeps its number of coins, also while the one of now is unknown.
    if (await isAlertSet(database(), accountId, alertId, put)) return null;
    const coins = exactAtoms(await circulatingNow(coin), coin.card.decimals);
    return coins?.n ? exactText(coins) : null;
  };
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
        up_to_date: alerts.every((alert) => alert.reachedMs !== null || nowMs - alert.checkedMs <= LATE_MS || isQuoteChanged(alert, coins.get(alert.coin_type))),
      } satisfies PriceAlerts);
    }),
    put: kit.route(spec(`PUT ${PRICE_ALERT_PATH}`, "social_price_alert"), async (context) => {
      const alertId = alertIdOf(context.request);
      const put = await readSocialJsonWithSchema(context.request, priceAlertPutSchema);
      const coin = (await coinsOf([put.coin_type])).get(put.coin_type);
      if (!coin || !tradeSourceOf(coin)) throw new SocialRouteError("not_found");
      requireUnit(put, coin);
      const accountId = context.account!.account_id;
      const level = { coinCount: await coinCountOf(accountId, alertId, put, coin), quoteType: put.unit === "price_quote" ? coin.quote.coinType : null };
      const alert = await context.transaction((social) => putAlert(social, accountId, alertId, put, level, now()), { label: "social.price_alert" });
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
