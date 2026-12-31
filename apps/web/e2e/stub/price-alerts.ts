/** The viewer's price alerts, kept here until a reset. A trade never sets one off: a spec says when one was reached. */
import { PRICE_ALERT_PATH, PRICE_ALERTS_PATH, PRICE_ALERTS_SEEN_PATH, priceAlertPutSchema, priceAlertSchema, priceAlertsSchema, priceAlertsSeenSchema, type PriceAlert } from "@blast/core/modules/social/contracts/price-alerts.ts";
import { normalizeStructTag } from "@mysten/sui/utils";

import { COINS } from "./board.ts";
import { checked, signedIn } from "./reads.ts";
import { json, type Route } from "./route.ts";

/** The coins the stub's charts count, one billion. */
const SUPPLY = "1000000000";
let alerts: PriceAlert[] = [];
let sets = 0;
export function resetPriceAlerts(): void { alerts = []; sets = 0; }

/** The viewer's newest waiting alert on a coin was reached just now. */
export function reachPriceAlert(symbol: string): boolean {
  const at = alerts.findIndex((alert) => alert.coin.symbol === symbol && alert.reached_ms === null);
  if (at < 0) return false;
  alerts = alerts.with(at, { ...alerts[at]!, reached_ms: Date.now() });
  return true;
}

const empty = () => new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });

export const priceAlertRoutes: Route[] = [
  { method: "GET", path: PRICE_ALERTS_PATH, handle: signedIn(() => json(checked(priceAlertsSchema, { alerts, up_to_date: true }))) },
  {
    method: "POST", path: PRICE_ALERTS_SEEN_PATH, handle: signedIn(async ({ request }) => {
      const { alerts: shown } = checked(priceAlertsSeenSchema, await request.json());
      alerts = alerts.map((alert) => shown.some(({ alert_id, set_no }) => alert_id === alert.alert_id && set_no === alert.set_no) ? { ...alert, seen: true } : alert);
      return empty();
    }),
  },
  {
    method: "PUT", path: PRICE_ALERT_PATH, handle: signedIn(async ({ request, params }) => {
      const put = checked(priceAlertPutSchema, await request.json());
      const coin = Object.values(COINS).find(({ coinType }) => normalizeStructTag(coinType) === put.coin_type);
      if (!coin) return json({ error: { code: "not_found", message: "Coin not found." } }, 404);
      const alert = checked(priceAlertSchema, {
        alert_id: params.alert_id, unit: put.unit, direction: put.direction, level: put.level, coin_count: put.unit === "market_cap_usd" ? SUPPLY : "1",
        armed_ms: Date.now(), reached_ms: null, set_no: String(++sets), trades_lost: false, seen: false,
        coin: { coin_type: put.coin_type, presale_id: null, symbol: coin.symbol, name: coin.name, icon_url: null, quote_type: normalizeStructTag("0x2::sui::SUI"), quote_symbol: "SUI" },
      });
      alerts = [alert, ...alerts.filter(({ alert_id }) => alert_id !== alert.alert_id)];
      return json(alert);
    }),
  },
  {
    method: "DELETE", path: PRICE_ALERT_PATH, handle: signedIn(({ params }) => {
      alerts = alerts.filter(({ alert_id }) => alert_id !== params.alert_id);
      return empty();
    }),
  },
];
