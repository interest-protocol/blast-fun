import { integerInRange } from "@blast/core/lib/config/bounded-integer.ts";
import { optionalSecret } from "@blast/core/lib/config/secret.ts";
import { ingressTrust } from "@blast/core/lib/web-security/ingress.ts";
import {
  partnerVerifierPooledUrl,
  primaryPooledUrl,
  replicaPooledUrl,
} from "@blast/core/modules/database/topology.ts";
import { parseRuntimeConfig } from "@blast/server/config/runtime-config.ts";
import { PRICE_ALERT_COINS_AT_ONCE } from "@blast/server/modules/social/price-alerts/watch.ts";
import { partnerCapacity } from "@blast/server/modules/partner-api-keys/capacity.ts";
import { validateBackendFleet } from "../config/fleet.ts";
import { backendTransportConfig, type Environment } from "../config/transport.ts";

/** Standalone hosting must reproduce the existing Vercel quota identity exactly. */
export function backendConfig(environment: Environment = process.env) {
  const config = backendTransportConfig(environment, "api");
  const rawMediaJobs = environment.BLAST_BACKEND_MAX_LAUNCH_MEDIA_JOBS;
  const maxLaunchMediaJobs = rawMediaJobs === undefined ? undefined : Number(rawMediaJobs);
  if (maxLaunchMediaJobs !== undefined && !integerInRange(maxLaunchMediaJobs, 1, 4)) {
    throw new Error("BLAST_BACKEND_MAX_LAUNCH_MEDIA_JOBS must be an integer from 1 to 4.");
  }
  // Coins whose price alerts are checked at a time. 0 turns the watch off.
  const priceAlertCoinsAtOnce = Number(
    environment.BLAST_PRICE_ALERT_COINS_AT_ONCE ?? PRICE_ALERT_COINS_AT_ONCE,
  );
  if (!integerInRange(priceAlertCoinsAtOnce, 0, 32)) {
    throw new Error("BLAST_PRICE_ALERT_COINS_AT_ONCE must be an integer from 0 to 32.");
  }
  // Render (which sets `RENDER`) kills an instance at most 300 s after SIGTERM. The API drains for its
  // longest private budget plus 10 s, and uncapped budgets reach 300 s, so on Render it must be capped.
  if (environment.RENDER && config.maxPrivateWorkMs === undefined) {
    throw new Error(
      "On Render the API requires BLAST_BACKEND_MAX_PRIVATE_WORK_MS (at most 280000), so its drain fits the 300-second shutdown limit.",
    );
  }
  const capacity = partnerCapacity(environment.BLAST_PARTNER_CAPACITY_CONFIG);
  const partnerReservedInflight =
    Math.floor(capacity.internalMaxInflight / capacity.maxReplicas) +
    capacity.tenants.reduce(
      (total, tenant) => total + Math.floor(tenant.maxInflight / capacity.maxReplicas),
      0,
    );
  if (partnerReservedInflight >= config.maxInflight - config.maxAdminInflight) {
    throw new Error("Partner concurrency reservations exceed backend capacity.");
  }
  const fleet = validateBackendFleet(environment, {
    role: "api",
    maxInflight: config.maxInflight,
    maxApiReplicas: capacity.maxReplicas,
  });
  const ingress = ingressTrust(environment);
  // Pools open on first use and read their own URLs; boot checks the endpoints now.
  primaryPooledUrl(environment);
  replicaPooledUrl(environment);
  partnerVerifierPooledUrl(environment);
  const runtime = parseRuntimeConfig(environment);
  const homeRankEnabled = environment.BLAST_HOME_RANK_STREAM_ENABLED === "true";
  const homeLanesEnabled = environment.BLAST_HOME_LANES_STREAM_ENABLED === "true";
  // The iPhone app's first screen is kept ready (`pad-home.ts`). While off, its lists are read when somebody asks.
  const padHomeEnabled = environment.BLAST_APP_HOME_READY === "true";
  // The PnL leaderboard's refresher (`trader-pnl.ts`) is on unless turned off; while it has stored
  // nothing the leaderboard serves its live read.
  const homeTraderPnlEnabled = environment.BLAST_HOME_TRADER_PNL_REFRESH !== "false";
  const analyticsOverviewToken = optionalSecret(environment, "BLAST_ANALYTICS_OVERVIEW_TOKEN");
  return {
    ...config,
    maxLaunchMediaJobs,
    ingress,
    partnerReservedInflight,
    fleet,
    runtime,
    homeRankEnabled,
    homeLanesEnabled,
    padHomeEnabled,
    homeTraderPnlEnabled,
    priceAlertCoinsAtOnce,
    analyticsOverviewToken,
  };
}
