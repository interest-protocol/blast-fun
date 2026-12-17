import { isSocialEnabled, isTradingVisible } from "@blast/core/lib/social-flag.ts";
import { requiredSiteOrigin } from "@blast/core/lib/site-origin.ts";
import { ingressTrust } from "@blast/core/lib/web-security/ingress.ts";
import { marketStreamEnabled } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { expectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { homeRankWindowSchema } from "@blast/core/modules/social/contracts/home-rank.ts";
import {
  blastInfraApiKey,
  blastInfraSocketUrl,
} from "@blast/core/modules/read-routing/blast-infra.ts";
import { validateBackendFleet } from "../config/fleet.ts";
import { backendTransportConfig, type Environment } from "../config/transport.ts";

/** API-only names: a hints instance with any of them set refuses to start. */
export const HINTS_FORBIDDEN = Object.freeze([
  "BLAST_BACKEND_GATEWAY_SECRET",
  "DATABASE_URL",
  "DATABASE_REPLICA_URL",
  "PARTNER_VERIFIER_DATABASE_URL",
  "DEFILLAMA_READ_DATABASE_URL",
  "WATCHER_DATABASE_URL",
  "PRESALE_ADMIN_TOKEN",
  "ADMIN_LOGIN_ADMISSION_TOKEN",
  "BLAST_PARTNER_CAPACITY_CONFIG",
]);

function resolveHomeRankOrigins(configured: string, trustedOrigins: readonly string[]) {
  const origins = configured.split(",").map((origin) => origin.trim());
  if (origins.some((origin) => !trustedOrigins.includes(origin))) {
    throw new Error("BLAST_HOME_RANK_SITE_ORIGIN must name existing trusted sites.");
  }
  if (new Set(origins).size !== origins.length) {
    throw new Error("BLAST_HOME_RANK_SITE_ORIGIN must not repeat a site.");
  }
  return origins;
}

/** Stream replicas have their own capability secret and no partner/SQL configuration. */
export function hintsConfig(environment: Environment = process.env) {
  for (const name of HINTS_FORBIDDEN) {
    if (environment[name]?.trim()) {
      throw new Error(`${name} must be absent from a hints backend.`);
    }
  }
  const transport = backendTransportConfig(environment, "hints");
  const fleet = validateBackendFleet(environment, {
    role: "hints",
    maxHintStreams: transport.maxHintStreams,
    maxInflight: transport.maxInflight,
  });
  if (!blastInfraApiKey(environment)) {
    throw new Error("Hints backend requires an infra API key.");
  }
  blastInfraSocketUrl(environment);
  const marketEnabled = marketStreamEnabled(environment);
  const marketExpected = marketEnabled ? expectedDeployment(environment) : null;
  if (marketEnabled && !marketExpected) {
    throw new Error("Market streams require an explicit expected deployment.");
  }
  const liveHost = environment.BLAST_LIVE_SOCKET_HOST?.trim() || null;
  if (liveHost && (!marketEnabled || !/^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(liveHost))) {
    throw new Error(
      "BLAST_LIVE_SOCKET_HOST must be a lowercase hostname, with market streams enabled.",
    );
  }
  const homeRankEnabled = environment.BLAST_HOME_RANK_STREAM_ENABLED === "true";
  const homeRankWindow = homeRankWindowSchema
    .default("1h")
    .parse(environment.BLAST_HOME_RANK_WINDOW);
  if (
    homeRankEnabled &&
    (!liveHost || !isSocialEnabled(environment) || !isTradingVisible(environment))
  ) {
    throw new Error(
      "Home rank streaming requires a live host and public social and trading visibility.",
    );
  }
  const homeLanesEnabled = environment.BLAST_HOME_LANES_STREAM_ENABLED === "true";
  if (
    homeLanesEnabled &&
    (!liveHost || !isSocialEnabled(environment) || !isTradingVisible(environment))
  ) {
    throw new Error(
      "Home lanes streaming requires a live host and public social and trading visibility.",
    );
  }
  const siteOrigin = requiredSiteOrigin(environment);
  const homeRankSiteOrigins = homeRankEnabled
    ? resolveHomeRankOrigins(environment.BLAST_HOME_RANK_SITE_ORIGIN ?? siteOrigin, [
        siteOrigin,
        ...transport.extraSites.map((site) => site.siteOrigin),
      ])
    : [];
  return {
    ...transport,
    homeRankEnabled,
    homeRankWindow,
    homeRankSiteOrigins,
    homeLanesEnabled,
    liveHost,
    fleet,
    marketEnabled,
    marketExpected,
    ingress: ingressTrust(environment),
    siteOrigin,
  };
}
