import { recordMetric } from "@blast/core/lib/metrics.ts";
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
  type PriceAlerts,
} from "@blast/core/modules/social/contracts/price-alerts.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import { followPathParameter } from "../follows/route.ts";
import { optionalSource } from "../optional-source.ts";
import { readSocialJsonWithSchema, type SocialRequestContext, type SocialRouteKit } from "../route-kit/route.ts";
import { checkAlerts, worthSaving } from "./check.ts";
import { hasCandles, type HistoryDependencies } from "./history.ts";
import { markAlertsSeen, putAlert, readAlerts, removeAlert, saveChecks, type StoredAlert } from "./store.ts";

const ALERT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type PriceAlertRoutesDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The primary: an account reads its alerts right after setting them. */
  database: () => ReadableDatabase;
  /** The listed coins among some types, with where each trades. */
  coinsOf: (coinTypes: readonly string[]) => Promise<ReadonlyMap<string, ListedCoinMarket>>;
  history: HistoryDependencies;
  now?: () => number;
}>;

function answerOf(alert: StoredAlert, coin: ListedCoinMarket | undefined): PriceAlert {
  const { coin_type, unit, direction, level, alertId, armedMs, reachedMs, seen } = alert;
  // A coin that is no longer listed keeps its alert, so its owner can still remove it.
  const { symbol, name } = coin?.card ?? coinLabel({ coinType: coin_type, symbol: null, name: null });
  return {
    alert_id: alertId,
    coin: { coin_type, presale_id: coin?.card.presale_id ?? null, symbol, name, icon_url: coin?.card.icon_url ?? null },
    unit, direction, level, armed_ms: armedMs, reached_ms: reachedMs, seen,
  };
}

const newestFirst = (left: StoredAlert, right: StoredAlert) => (right.reachedMs ?? right.armedMs) - (left.reachedMs ?? left.armedMs);

function noContent(context: SocialRequestContext): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store", "X-Request-ID": context.requestId } });
}

/** The price alert routes (contract in `contracts/price-alerts.ts`). Private to the account. */
export function createPriceAlertRoutes({ kit, database, coinsOf, history, now = Date.now }: PriceAlertRoutesDependencies) {
  const spec = (name: string, bucket: "social_read" | "social_price_alert") =>
    ({ name, auth: "account", account: "required", bucket, cache: "private" }) as const;
  const alertIdOf = (request: Request) => followPathParameter(request, PRICE_ALERT_PREFIX, ALERT_ID, "alert_id");

  /** The waiting alerts after a check, those it found reached with their time, and whether every one was checked until now. */
  async function checked(context: SocialRequestContext, waiting: readonly StoredAlert[], coins: ReadonlyMap<string, ListedCoinMarket>) {
    if (waiting.length === 0) return { alerts: waiting, upToDate: true };
    const started = performance.now();
    const { checks, upToDate } = await checkAlerts(waiting, coins, now(), history);
    const saving = checks.filter(worthSaving);
    const saved = saving.length
      ? await context.transaction((social) => saveChecks(social, context.account!.account_id, saving), { label: "social.price_alert_check" })
      : new Set<string>();
    const reached = new Map(saving.flatMap(({ alert, reachedMs }) => reachedMs !== null && saved.has(alert.alertId) ? [[alert.alertId, reachedMs]] : []));
    recordMetric("social.price_alerts", { waiting: waiting.length, reached: reached.size, upToDate, ms: Math.round(performance.now() - started) });
    return { alerts: waiting.map((alert) => ({ ...alert, reachedMs: reached.get(alert.alertId) ?? null })), upToDate };
  }

  return Object.freeze({
    list: kit.route(spec(`GET ${PRICE_ALERTS_PATH}`, "social_read"), async (context) => {
      const stored = await readAlerts(database(), context.account!.account_id, now());
      const waiting = stored.filter(({ reachedMs }) => reachedMs === null);
      const coins = stored.length
        ? await optionalSource("price_alert_coins", () => coinsOf([...new Set(stored.map((alert) => alert.coin_type))]), new Map<string, ListedCoinMarket>())
        : new Map<string, ListedCoinMarket>();
      const { alerts, upToDate } = await checked(context, waiting, coins);
      const all = [...alerts, ...stored.filter(({ reachedMs }) => reachedMs !== null)].sort(newestFirst);
      return context.json({ alerts: all.map((alert) => answerOf(alert, coins.get(alert.coin_type))), up_to_date: upToDate } satisfies PriceAlerts);
    }),
    put: kit.route(spec(`PUT ${PRICE_ALERT_PATH}`, "social_price_alert"), async (context) => {
      const alertId = alertIdOf(context.request);
      const put = await readSocialJsonWithSchema(context.request, priceAlertPutSchema);
      const coin = (await coinsOf([put.coin_type])).get(put.coin_type);
      if (!coin || !hasCandles(coin)) throw new SocialRouteError("not_found");
      const alert = await context.transaction((social) => putAlert(social, context.account!.account_id, alertId, put, now()), { label: "social.price_alert" });
      return context.json(answerOf(alert, coin));
    }),
    remove: kit.route(spec(`DELETE ${PRICE_ALERT_PATH}`, "social_price_alert"), async (context) => {
      const alertId = alertIdOf(context.request);
      await context.transaction((social) => removeAlert(social, context.account!.account_id, alertId), { label: "social.price_alert_remove" });
      return noContent(context);
    }),
    seen: kit.route(spec(`POST ${PRICE_ALERTS_SEEN_PATH}`, "social_price_alert"), async (context) => {
      const body = await readSocialJsonWithSchema(context.request, priceAlertsSeenSchema);
      await context.transaction((social) => markAlertsSeen(social, context.account!.account_id, body.alert_ids, now()), { label: "social.price_alert_seen" });
      return noContent(context);
    }),
  });
}
