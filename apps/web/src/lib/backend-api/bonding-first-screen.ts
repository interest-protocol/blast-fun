import "server-only";

import { observeMetric } from "@blast/core/lib/metrics.ts";
import { frontendClientAddress, ingressHeaders } from "@blast/core/modules/backend-api/frontend-ingress.ts";
import { relayConfig } from "@blast/server/private/relay-config.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { canSeedBondingSnapshot, FEATURED_PATH, readCachedBondingSnapshot } from "./bonding-snapshot-cache.ts";
import { admittedBondingCatalogUrl, beforeDeadline } from "./bonding.ts";

const FEATURED_URL = new URL(FEATURED_PATH, SITE_ORIGIN);
const CACHE_LOOKUP_TIMEOUT_MS = 150;

async function readSnapshot(scope: string, read: "featured" | "catalog", run: string) {
  try {
    const snapshot = await beforeDeadline(readCachedBondingSnapshot(scope, read), AbortSignal.timeout(CACHE_LOOKUP_TIMEOUT_MS));
    if (!snapshot) {
      observeMetric("bonding.snapshot_audit", { run, read, outcome: "miss" });
      return null;
    }
    const now = Date.now();
    const fresh = canSeedBondingSnapshot(snapshot, read, now);
    observeMetric("bonding.snapshot_audit", { run, read, outcome: fresh ? "used" : "too_old", readAgeMs: now - snapshot.nowMs });
    return fresh ? snapshot : null;
  } catch {
    observeMetric("bonding.snapshot_audit", { run, read, outcome: "fallback" });
    return null;
  }
}

export function readBondingFirstScreen(requestHeaders: Headers, run: string) {
  const config = relayConfig();
  const scope = config.bondingAuditScope;
  if (!config.gatewaySecret || !scope || !config.quotaNamespace || !config.apiOrigin ||
    !frontendClientAddress(new Request(FEATURED_URL, { headers: ingressHeaders(requestHeaders) }), config.ingress)) {
    return { hero: Promise.resolve(null), catalog: Promise.resolve(null) };
  }
  const catalogUrl = admittedBondingCatalogUrl(requestHeaders, webConfig().gate);
  return {
    hero: readSnapshot(scope, "featured", run).then((data) => data && { ...data, details: {} }),
    catalog: catalogUrl ? readSnapshot(scope, "catalog", run) : Promise.resolve(null),
  };
}
