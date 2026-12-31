import {
  PRICE_ALERTS_PATH,
  PRICE_ALERTS_SEEN_PATH,
  priceAlertPath,
  priceAlertSchema,
  priceAlertsSchema,
  type PriceAlert,
  type PriceAlertPut,
  type PriceAlerts,
  type PriceAlertsSeen,
} from "@blast/core/web/contracts/price-alerts.ts";
import { z } from "@blast/core/lib/zod.ts";

import { callSocialApi, type ApiResult, type SocialApiOptions } from "#web/components/social/social-api.ts";

/** The viewer's price alerts (`PRICE_ALERTS_PATH`), each through the shared signed-in call, never cached. */

const noBodySchema = z.null();

export function fetchPriceAlerts(options: SocialApiOptions): Promise<ApiResult<PriceAlerts>> {
  return callSocialApi(options, PRICE_ALERTS_PATH, { method: "GET" }, priceAlertsSchema);
}

/** Sets an alert under an id the page made, or moves the one that has it. The same values again change nothing. */
export function putPriceAlert(options: SocialApiOptions, alertId: string, body: PriceAlertPut): Promise<ApiResult<PriceAlert>> {
  return callSocialApi(options, priceAlertPath(alertId), { method: "PUT", body }, priceAlertSchema);
}

export function deletePriceAlert(options: SocialApiOptions, alertId: string): Promise<ApiResult<null>> {
  return callSocialApi(options, priceAlertPath(alertId), { method: "DELETE" }, noBodySchema);
}

/** Tells the server which crossings a page showed, so no other tab or device announces them again. */
export function markPriceAlertsSeen(options: SocialApiOptions, body: PriceAlertsSeen): Promise<ApiResult<null>> {
  return callSocialApi(options, PRICE_ALERTS_SEEN_PATH, { method: "POST", body }, noBodySchema);
}
