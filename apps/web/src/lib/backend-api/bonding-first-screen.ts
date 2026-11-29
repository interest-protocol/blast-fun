import "server-only";

import { unstable_cache } from "next/cache";
import { bondingAuditHeaders } from "@blast/core/modules/backend-api/bonding-origin-audit.ts";
import { frontendClientAddress, ingressHeaders } from "@blast/core/modules/backend-api/frontend-ingress.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { parseDiscoveryResponse, type DiscoveryResponse } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { relayConfig } from "@blast/server/private/relay-config.ts";
import { createPublicPresaleReader } from "@blast/server/modules/social/presales/public-reads.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { discoveryNext, discoveryRows, withoutTestLaunches } from "#web/lib/test-launches.ts";
import { backendFirstPartyRead } from "#web/modules/partner-api/v1/relay.ts";
import { admittedBondingCatalogUrl, beforeDeadline } from "./bonding.ts";
import { boundedPageText } from "./private-page-read.ts";

const FEATURED_URL = new URL("/api/launchpad/discovery?catalog=featured", SITE_ORIGIN);
const CACHE_SECONDS = 5;
const MAX_CACHED_READ_AGE_MS = 8_000;
const MAX_SOURCE_AGE_MS = 15_000;
const ORIGIN_TIMEOUT_MS = 900;
const join = processSingleton("web.bonding-first-screen", () => createPublicPresaleReader());

type Read = "featured" | "catalog";
type Snapshot = Readonly<{ answer: DiscoveryResponse; nowMs: number }>;

export function canSeedBondingSnapshot(snapshot: Snapshot, read: Read, now: number): boolean {
  const { section } = snapshot.answer;
  if (section.state !== "available" && section.state !== "empty") return false;
  const sourceTime = section.provenance?.timestampMs;
  if (sourceTime == null || sourceTime > now || now - sourceTime > MAX_SOURCE_AGE_MS ||
    snapshot.nowMs > now || now - snapshot.nowMs > MAX_CACHED_READ_AGE_MS) return false;
  return read !== "catalog" || discoveryRows(snapshot.answer) > 0 || discoveryNext(snapshot.answer) === null;
}

/** Independently reusable committed public snapshots, with a hard age limit on revalidated results. */
async function readSnapshot(read: Read, url: URL, ingress: Headers, scope: string, run: string) {
  const key = ["bonding-first-screen-v1", scope, url.href];
  try {
    const cached = unstable_cache(async (): Promise<Snapshot> => {
      const nowMs = Date.now();
      const signal = AbortSignal.timeout(ORIGIN_TIMEOUT_MS);
      const response = backendFirstPartyRead(new Request(url, { headers: bondingAuditHeaders(ingress, run), signal }));
      const body = await beforeDeadline(
        response.then((reply) => boundedPageText(reply, 128 * 1024, "Bonding first screen unavailable")),
        signal,
      );
      const answer = withoutTestLaunches(parseDiscoveryResponse(JSON.parse(body)));
      const snapshot = { answer, nowMs };
      if (!canSeedBondingSnapshot(snapshot, read, Date.now())) throw new Error("Bonding snapshot unavailable");
      return snapshot;
    }, key, { revalidate: CACHE_SECONDS });
    const snapshot = await beforeDeadline(join(key.join("\n"), cached, 0), AbortSignal.timeout(1_000));
    const fresh = canSeedBondingSnapshot(snapshot, read, Date.now());
    observeMetric("bonding.snapshot_audit", { run, read, outcome: fresh ? "used" : "too_old", readAgeMs: Date.now() - snapshot.nowMs });
    return fresh ? snapshot : null;
  } catch {
    observeMetric("bonding.snapshot_audit", { run, read, outcome: "fallback" });
    return null;
  }
}

/** One first-screen read starts independent market blocks. The carousel's optional presentation
 * details use its existing browser query and cannot hold the document or catalog. */
export function readBondingFirstScreen(requestHeaders: Headers, run: string) {
  const ingress = ingressHeaders(requestHeaders);
  const config = relayConfig();
  const scope = config.bondingAuditScope;
  if (!config.gatewaySecret || !scope || !config.quotaNamespace || !config.apiOrigin ||
    !frontendClientAddress(new Request(FEATURED_URL, { headers: ingress }), config.ingress)) {
    return { hero: Promise.resolve(null), catalog: Promise.resolve(null) };
  }
  const catalogUrl = admittedBondingCatalogUrl(requestHeaders, webConfig().gate);
  const featured = readSnapshot("featured", FEATURED_URL, ingress, scope, run);
  const catalog = catalogUrl ? readSnapshot("catalog", catalogUrl, ingress, scope, run) : Promise.resolve(null);
  return {
    hero: featured.then((data) => data && { ...data, details: {} }),
    catalog,
  };
}
