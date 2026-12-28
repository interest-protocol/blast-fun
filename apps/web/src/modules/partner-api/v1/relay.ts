import { bondingOriginAudit } from "@blast/core/modules/backend-api/bonding-origin-audit.ts";
import { frontendClientAddress, SHARED_RENDER_ADDRESS } from "@blast/core/modules/backend-api/frontend-ingress.ts";
import { relayConfig, type RelayConfig } from "@blast/server/private/relay-config.ts";
import { publicErrorResponse } from "@blast/core/lib/http-errors.ts";
import { INTERNAL_READ_PREFIX } from "@blast/core/modules/backend-api/gateway.ts";
import { HOLDER_HISTORY_WAIT_MS, readsHolderHistory } from "@blast/core/modules/backend-api/holder-history.ts";
import { callBackend, type BackendFetch } from "@blast/core/modules/backend-api/relay-client.ts";
import { firstPartyReadCodes } from "@blast/server/modules/partner-api/v1/failures.ts";
import {
  canonicalFirstPartyAlias,
  firstPartyReadRoute,
  partnerV1Route,
} from "@blast/server/modules/partner-api/v1/paths.ts";
import { projectedResponse, v1Projection } from "@blast/server/modules/partner-api/v1/presales.ts";
import { partnerResponseHeaders } from "@blast/core/modules/backend-api/partner-http.ts";
import {
  anonymousPartnerHeaders,
  applyPartnerApiHeaders,
} from "@blast/server/modules/partner-api/v1/response.ts";

type ReadHandler = (request: Request) => Promise<Response>;

const TIMEOUT_MS = 5_000;

/**
 * A chart's first candle read (`opening=1`) may be answered with candles the edge near the trader kept up to five minutes
 * (Jose, 2026-12-27). The chart draws them marked as updating, takes no price from them and reads again. It is a CDN key of
 * its own, so no other read is ever given old candles. The backend never sees it.
 */
export const OPENING_CANDLES = {
  path: /^\/api\/launchpad\/market\/pools\/[^/]+\/[^/]+\/candles$/,
  cacheControl: "public, max-age=0, s-maxage=5, stale-while-revalidate=295",
} as const;

/** Takes `opening` off a chart's first candle read; whether it was one. */
function takeOpening(path: string, params: URLSearchParams): boolean {
  if (!OPENING_CANDLES.path.test(path) || params.getAll("opening").join() !== "1") return false;
  params.delete("opening");
  return true;
}

/** Only an answer the backend lets the CDN keep is kept longer. */
function keptLonger(response: Response): Response {
  if (response.status !== 200 || !response.headers.get("cache-control")?.startsWith("public")) return response;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", OPENING_CANDLES.cacheControl);
  return new Response(response.body, { status: 200, headers });
}

function unavailable(code: string, route?: string): Response {
  return publicErrorResponse(
    code,
    "Public API is temporarily unavailable.",
    503,
    { route },
  );
}

function partnerUnavailable(request: Request, route: string): Response {
  return applyPartnerApiHeaders(
    unavailable("partner_api_unavailable", route),
    partnerResponseHeaders(request.headers.get("origin")),
  );
}

export function createBackendRelay(
  origin: string,
  secret: string,
  options: {
    namespace: string;
    firstParty?: boolean;
    bondingAuditScope?: string;
    clientAddress: (request: Request) => string | null;
    fetch?: BackendFetch;
  },
): ReadHandler {
  const bondingAuditScope = options.firstParty ? options.bondingAuditScope : undefined;
  return async (request) => {
    let unavailableRoute = "partner.relay_ingress";
    try {
      if (options.firstParty && request.headers.has("x-blast-partner-key")) {
        return publicErrorResponse(
          "partner_read_forbidden",
          "Use the partner API for partner credentials.",
          403,
        );
      }
      const clientAddress = options.clientAddress(request);
      if (!clientAddress) throw new Error("Untrusted frontend ingress");
      unavailableRoute = "partner.relay_request";
      const source = new URL(request.url);
      const canonicalPath = options.firstParty
        ? firstPartyCanonicalPath(source.pathname)
        : source.pathname;
      if (!canonicalPath || !(options.firstParty ? firstPartyReadRoute(canonicalPath) : partnerV1Route(canonicalPath))) {
        if (options.firstParty)
          return publicErrorResponse(
            "partner_read_forbidden",
            "This endpoint is not available.",
            403,
          );
        return applyPartnerApiHeaders(
          publicErrorResponse("not_found", "Not found.", 404),
          partnerResponseHeaders(request.headers.get("origin")),
        );
      }
      const { target, opening } = backendRead(source, canonicalPath, origin, options.firstParty === true);
      unavailableRoute = "partner.relay_upstream";
      const relayed = await callBackend({
        url: target,
        method: request.method,
        headers: relayRequestHeaders(request, options.firstParty),
        signing: { scheme: "gateway", secret, ip: clientAddress, namespace: options.namespace },
        signal: request.signal,
        timeoutMs: readsHolderHistory(canonicalPath) ? HOLDER_HISTORY_WAIT_MS.relay : TIMEOUT_MS,
        redirect: "error",
        fetch: bondingOriginAudit(request, options.fetch, bondingAuditScope !== undefined),
      });
      // Partners get the published v1 shape whatever the backend's version; first-party reads
      // keep every field (blast-v2#566).
      unavailableRoute = "partner.relay_projection";
      const projection = options.firstParty || request.method !== "GET" ? null : v1Projection(partnerV1Route(canonicalPath)!.name, canonicalPath);
      if (projection) return await projectedResponse(relayed, projection);
      return opening ? keptLonger(relayed) : relayed;
    } catch {
      if (!options.firstParty) return partnerUnavailable(request, unavailableRoute);
      const path = firstPartyCanonicalPath(new URL(request.url).pathname);
      return unavailable(firstPartyReadCodes(path ?? "").unavailable);
    }
  };
}

/** Where the backend answers the read, and whether it is a chart's first candle read. */
function backendRead(source: URL, canonicalPath: string, origin: string, firstParty: boolean) {
  const target = new URL((firstParty ? INTERNAL_READ_PREFIX : "") + canonicalPath + source.search, origin);
  return { target, opening: firstParty && takeOpening(source.pathname, target.searchParams) };
}

/** Anonymous upstream headers; only the partner (not first-party) relay forwards its key. */
function relayRequestHeaders(
  request: Request,
  firstParty: boolean | undefined,
): Headers {
  const headers = anonymousPartnerHeaders(request);
  if (!firstParty && request.headers.has("x-blast-partner-key"))
    headers.set(
      "x-blast-partner-key",
      request.headers.get("x-blast-partner-key")!,
    );
  // Gzip on the Vercel-to-Render hop; the relay client decodes it and drops the
  // upstream encoding and length before the answer leaves.
  headers.set("accept-encoding", "gzip");
  return headers;
}

/** The relay `config` configures, or null while its origin, secret or namespace is unset. */
function configuredRelay(
  config: RelayConfig,
  firstParty: boolean,
  clientAddress: (request: Request) => string | null = (request) => frontendClientAddress(request, config.ingress),
): ReadHandler | null {
  if (config.apiOrigin === null || config.gatewaySecret === null || config.quotaNamespace === null) return null;
  return createBackendRelay(config.apiOrigin, config.gatewaySecret, {
    firstParty,
    bondingAuditScope: config.bondingAuditScope,
    namespace: config.quotaNamespace,
    clientAddress,
  });
}

/** The partner relay over `config`, else the process's; a missing or unparsable config answers 503. */
export function backendPartnerRelay(config?: RelayConfig): ReadHandler {
  const unconfigured: ReadHandler = async (request) =>
    partnerUnavailable(request, "partner.relay_configuration");
  try {
    return configuredRelay(config ?? relayConfig(), false) ?? unconfigured;
  } catch {
    return unconfigured;
  }
}

/** Only explicitly public frontend paths can use the authenticated read relay. */
export function firstPartyCanonicalPath(path: string): string | null {
  if (partnerV1Route(path)?.name === "defillama") return path;
  let canonical: string;
  if (path.startsWith("/api/social/presales") || path === "/api/social/prices")
    canonical = "/api/v1" + path.slice("/api/social".length);
  else if (
    path.startsWith("/api/launchpad/market/") ||
    path.startsWith("/api/launchpad/wallets/") ||
    ["/api/launchpad/discovery", "/api/launchpad/search"].includes(path)
  )
    canonical = "/api/v1" + path.slice("/api/launchpad".length);
  else return null;
  // The validated browser client uses blast-infra’s resource name.
  canonical = canonicalFirstPartyAlias(canonical);
  return firstPartyReadRoute(canonical) ? canonical : null;
}

export async function backendFirstPartyRead(
  request: Request,
  config?: RelayConfig,
): Promise<Response> {
  let relay: ReadHandler | null;
  try {
    relay = configuredRelay(config ?? relayConfig(), true);
  } catch {
    relay = null;
  }
  if (relay) return relay(request);
  return unavailable(
    firstPartyReadCodes(
      firstPartyCanonicalPath(new URL(request.url).pathname) ?? "",
    ).unavailable,
  );
}

/** A first-party read for a shared page copy's render, which has no visitor (`SHARED_RENDER_ADDRESS`). */
export async function backendSharedPageRead(request: Request): Promise<Response> {
  let relay: ReadHandler | null;
  try {
    relay = configuredRelay(relayConfig(), true, () => SHARED_RENDER_ADDRESS);
  } catch {
    relay = null;
  }
  if (relay) return relay(request);
  return unavailable(firstPartyReadCodes(firstPartyCanonicalPath(new URL(request.url).pathname) ?? "").unavailable);
}
