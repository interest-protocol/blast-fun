// Loaded by the Vercel build gate under plain Node (scripts/partner-api-live/runtime.mjs):
// no `server-only`, no `@/` or `#web/` alias, erasable TypeScript only across the import closure.
import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";
import { optionalSecret, requiredSecret } from "@blast/core/lib/config/secret.ts";
import { gateKeys, rotatingGateKeys, type GateKeys } from "@blast/core/lib/web-security/gate-cookie.ts";
import { configuredSigningChain, type SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { expectedDeployment, type ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { PresaleDeploymentState } from "@blast/core/modules/presale/deployment/contracts.ts";
import { readPresaleDeploymentIdentity } from "@blast/core/modules/presale/deployment/service.ts";
import { MAYAN_BRIDGE_OUT_DEV_ORIGIN } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";
import { concurrencyFromEnvironment } from "@blast/server/lib/concurrency.ts";
import { parseRelayConfig, type RelayConfig } from "@blast/server/private/relay-config.ts";

import { readPresaleConfig, type PresaleConfig } from "../components/presale/config.ts";
import { readBridgeEnabled } from "../components/social/bridge/bridge-config.ts";
import { boostsLinkUrl } from "./launchpad/boosts-link.ts";
import { parsePageCacheFamilies, type PageCacheFamily } from "./web-security/page-cache.ts";

type Environment = Readonly<Record<string, string | undefined>>;

/** What the API gate (`web-security/api-gate.ts`) checks requests against. */
export type GateConfig = Readonly<{
  /** `BLAST_GATE_SECRET` (and `BLAST_GATE_SECRET_PREVIOUS`); a per-process key on local runs; null otherwise. */
  keys: GateKeys | null;
  /** `CRON_SECRET`: Vercel Cron's bearer, which skips the gate on maintenance routes. */
  cronSecret: string | null;
}>;

/**
 * The web process's server settings, parsed once (`server-config.ts`
 * `webConfig()`). Production requires the relay values, `BLAST_GATE_SECRET`
 * and `NEXT_PUBLIC_SITE_URL`; everything else is optional and turns its
 * feature off when unset. A set value that does not parse always fails, and
 * the error names only the variable. Exception: the presale settings keep
 * their per-setting "unavailable" state (`readPresaleConfig`).
 * Flags (`launch-flags`, `social-flag`, `experience`, `metrics`)
 * stay live environment reads.
 */
export type WebConfig = Readonly<{
  relay: RelayConfig;
  gate: GateConfig;
  /** `BLAST_DEV_SITE_PASSWORD`, set only on the Vercel dev environment. */
  devSitePassword: string | null;
  coinShareImageConcurrency: number;
  /** `BLAST_AIRDROP_CONCURRENCY`: an airdrop's transactions in flight at once in the browser, 1 to 8 (default 4). */
  airdropConcurrency: number;
  /** `PRIVY_APP_ID`, trimmed; null turns Privy sign-in off. */
  privyAppId: string | null;
  telegramEnabled: boolean;
  telegramOwner: Readonly<{ accountId: string; did: string }> | null;
  telegramDepositsEnabled: boolean;
  /** `BLAST_BOOSTS_URL`: a public HTTPS link, or null for no link. */
  boostsUrl: string | null;
  /** `BLAST_NETWORK` with `BLAST_DEPLOYMENT_FINGERPRINT`: both or neither. */
  expectedDeployment: ExpectedDeployment | null;
  /** The released deployment on `BLAST_NETWORK` browsers sign against, or null. */
  signingChain: SigningChainConfig | null;
  presaleDeployment: PresaleDeploymentState;
  presale: PresaleConfig;
  /**
   * `NEXT_PUBLIC_MAYAN_BRIDGE_ENABLED=1` off production; false hides Bridge to Sui.
   * Our hold: production stays off until one small real bridge per call shape arrives.
   */
  bridge: boolean;
  bridgeOut: boolean;
  /** The dev component catalog (`/dev/ui`) is on in every deployment but production. */
  catalog: boolean;
  /** `BLAST_CATALOG_BUILD`: the check that opens every catalog frame, in a build of its own with no API. */
  catalogCheck: boolean;
  /** The dev.blast.fun custom environment stays out of search results. */
  searchIndexingAllowed: boolean;
  /** New filters can use the published board until the shared Home API accepts them. */
  legacyDevLaunchFilters: boolean;
  /**
   * The canonical Dev backend currently serves the base 24-hour board only.
   * Remove this pin when main's backend accepts dex_swaps, dex_sides and live_metrics on /api/app/home.
   */
  legacyDevHomeBoard: boolean;
  /** The Dev custom environment on the dev branch with its canonical site origin. */
  canonicalDev: boolean;
  /** `NODE_ENV` is development: the CSP allows the dev server's eval and websocket. */
  development: boolean;
  /** The direct market socket, or null when it is off and tabs have no live stream. */
  liveSocket: LiveSocketConfig | null;
  /** Server-only credentials for accepting Vercel timing logs and writing their projection to Loki. */
  timingDrain: TimingDrainConfig | null;
  /** `BLAST_PAGE_CACHE`: the page families whose anonymous visits get a shared copy. Empty by default. */
  pageCache: ReadonlySet<PageCacheFamily>;
  /** `next build` is prerendering (`NEXT_PHASE`): a shared copy then stores even a failed read, so an outage never fails a deploy. */
  building: boolean;
}>;

/**
 * `BLAST_LIVE_SOCKET_URL`: the hints process's `wss://…/v1/socket`. Unset is
 * the kill switch: no tab streams. Tickets are signed with the hints gateway
 * secret, so the socket needs the hints upstream.
 */
export type LiveSocketConfig = Readonly<{ url: string; origin: string }>;
type TimingDrainConfig = Readonly<{ secret: string; project: string; endpoint: string; user: string; token: string }>;

export function parseWebConfig(environment: Environment): WebConfig {
  const { branch, production, target } = deploymentIdentity(environment);
  const liveEnvironment = target === "dev" && !production ? devLiveEnvironment(environment) : environment;
  const relay = parseRelayConfig(liveEnvironment);
  const presale = readPresaleConfig(environment);
  const bridge = readBridgeEnabled(environment) && !production;
  const accountId = environment.BLAST_TELEGRAM_OWNER_ACCOUNT_ID?.trim();
  const did = environment.BLAST_TELEGRAM_OWNER_DID?.trim();
  const canonicalDev = target === "dev" && branch === "dev" && !production && relay.siteOrigin === "https://dev.blast.fun";

  return {
    relay,
    gate: gateConfig(environment, production),
    devSitePassword: optionalSecret(environment, "BLAST_DEV_SITE_PASSWORD"),
    coinShareImageConcurrency: concurrencyFromEnvironment(environment, "BLAST_COIN_SHARE_IMAGE_CONCURRENCY", 2, 8),
    airdropConcurrency: concurrencyFromEnvironment(environment, "BLAST_AIRDROP_CONCURRENCY", 4, 8),
    privyAppId: environment.PRIVY_APP_ID?.trim() || null,
    telegramEnabled: environment.BLAST_TELEGRAM_ENABLED === "true",
    telegramOwner: accountId && did ? { accountId, did } : null,
    telegramDepositsEnabled: !production && environment.BLAST_TELEGRAM_ENABLED === "true" &&
      environment.BLAST_TELEGRAM_AI_DEPOSITS_ENABLED === "true",
    boostsUrl: boostsLinkUrl(environment.BLAST_BOOSTS_URL),
    expectedDeployment: expectedDeployment(environment),
    signingChain: configuredSigningChain(environment),
    presaleDeployment: readPresaleDeploymentIdentity(environment),
    presale,
    bridge,
    bridgeOut: bridge && relay.siteOrigin === MAYAN_BRIDGE_OUT_DEV_ORIGIN && environment.NEXT_PUBLIC_MAYAN_BRIDGE_OUT_DEV === "1",
    catalog: !production,
    catalogCheck: environment.BLAST_CATALOG_BUILD === "1",
    searchIndexingAllowed: target !== "dev",
    legacyDevLaunchFilters: target === "dev" && !production,
    legacyDevHomeBoard: canonicalDev,
    canonicalDev,
    development: environment.NODE_ENV === "development",
    liveSocket: liveSocketConfig(liveEnvironment, relay),
    timingDrain: timingDrainConfig(environment),
    pageCache: parsePageCacheFamilies(environment.BLAST_PAGE_CACHE),
    // Next's PHASE_PRODUCTION_BUILD, set by `next build` before it prerenders.
    building: environment.NEXT_PHASE === "phase-production-build",
  };
}

function devLiveEnvironment(environment: Environment): Environment {
  const url = environment.BLAST_DEV_LIVE_SOCKET_URL?.trim();
  const origin = environment.BLAST_DEV_HINTS_ORIGIN?.trim();
  const secret = environment.BLAST_DEV_HINTS_GATEWAY_SECRET?.trim();
  if (!url && !origin && !secret) return environment;
  if (!url || !origin || !secret) {
    throw new Error("Dev live activity needs BLAST_DEV_LIVE_SOCKET_URL, BLAST_DEV_HINTS_ORIGIN and BLAST_DEV_HINTS_GATEWAY_SECRET.");
  }
  return {
    ...environment,
    BLAST_LIVE_SOCKET_URL: url,
    BLAST_BACKEND_HINTS_ORIGIN: origin,
    BLAST_BACKEND_HINTS_GATEWAY_SECRET: secret,
  };
}

function timingDrainConfig(environment: Environment): TimingDrainConfig | null {
  const secret = environment.TIMING_DRAIN_SECRET;
  const project = environment.TIMING_DRAIN_PROJECT_ID;
  const endpoint = environment.TIMING_LOKI_URL;
  const user = environment.TIMING_LOKI_USER;
  const token = environment.TIMING_LOKI_TOKEN;
  if (endpoint && !/^https:\/\/logs-[a-z0-9-]+\.grafana\.net\/loki\/api\/v1\/push$/.test(endpoint)) {
    throw new Error("TIMING_LOKI_URL must be a Grafana Cloud Logs HTTPS push endpoint.");
  }
  return secret && project && endpoint && user && token ? { secret, project, endpoint, user, token } : null;
}

function liveSocketConfig(environment: Environment, relay: RelayConfig): LiveSocketConfig | null {
  const raw = environment.BLAST_LIVE_SOCKET_URL?.trim();
  if (!raw) return null;
  const url = URL.canParse(raw) ? new URL(raw) : null;
  const local = url?.protocol === "ws:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (!url || (url.protocol !== "wss:" && !local) || url.pathname !== "/v1/socket" || url.search || url.hash || url.username || url.password) {
    throw new Error("BLAST_LIVE_SOCKET_URL must be a wss:// URL ending in /v1/socket.");
  }
  if (relay.hints === null) throw new Error("BLAST_LIVE_SOCKET_URL needs BLAST_BACKEND_HINTS_ORIGIN and its gateway secret.");
  return { url: url.href, origin: url.origin };
}

function gateConfig(environment: Environment, production: boolean): GateConfig {
  const current = production
    ? requiredSecret(environment, "BLAST_GATE_SECRET")
    : optionalSecret(environment, "BLAST_GATE_SECRET");
  const previous = optionalSecret(environment, "BLAST_GATE_SECRET_PREVIOUS");

  return {
    // Without a secret, local runs get a per-process key and hosted builds refuse gated requests.
    keys: current === null ? gateKeys(environment) : rotatingGateKeys(current, previous),
    cronSecret: optionalSecret(environment, "CRON_SECRET"),
  };
}
