import { referralCallsign, REFERRAL_COOKIE, REFERRAL_MAX_AGE } from "@blast/core/modules/social/referrals/contracts.ts";
import { NextResponse, userAgent, type NextRequest, type ProxyConfig } from "next/server";
import { publicErrorResponse } from "@blast/core/lib/http-errors.ts";
import { CANONICAL_REDIRECT_MAX_AGE, canonicalHostRedirect } from "@blast/core/lib/site-origin.ts";
import { presaleConnectSources } from "#web/components/presale/config.ts";
import { bridgeConnectSources } from "#web/components/social/bridge/bridge-config.ts";
import { isBlastExperienceEnabled } from "#web/lib/experience.ts";
import { isSocialEnabled } from "@blast/core/lib/social-flag.ts";
import {
  decideMissionControlRoute,
  notFoundAnswersJson,
  SOCIAL_ENTRY,
  socialProfileTarget,
} from "@blast/core/lib/mission-control/route-policy.ts";
import {
  apiGateVerdict,
  gateRefusalResponse,
  gateUnavailableResponse,
  pageGateCookie,
} from "#web/lib/web-security/api-gate.ts";
import { securityHeaders } from "#web/lib/web-security/browser-policy.ts";
import { isDevSite, protectDevSite } from "#web/lib/web-security/dev-site-access.ts";
import {
  EDGE_CACHE_HEADER,
  EDGE_KEY_HEADER,
  EDGE_PAGE_CACHE,
  EDGE_PAGE_HEADER,
  edgeKeyMatches,
} from "@blast/core/lib/web-security/edge-page.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { isPartnerRequest, partnerResponseHeaders, PARTNER_KEY_HEADER } from "@blast/core/modules/backend-api/partner-http.ts";
import { anonymousPartnerHeaders } from "@blast/server/modules/partner-api/v1/response.ts";
import { applyPartnerBrowserHeaders } from "#web/lib/web-security/partner-response.ts";
import { partnerV1Route, isRegionalPartnerRead } from "@blast/server/modules/partner-api/v1/paths.ts";

/**
 * `nonce: null` for the prerendered pages (`PRERENDERED_PAGES`), which the CDN
 * serves without one.
 */
function browserSecurityHeaders(nonce: string | null): Readonly<Record<string, string>> {
  return securityHeaders({
    nonce,
    development: webConfig().development,
    // Every page carries them, so a client-side navigation into the presale keeps working.
    presaleConnectSources: presaleConnectSources(webConfig().presale),
    bridgeConnectSources: bridgeConnectSources(webConfig().bridge),
    liveSocketOrigin: webConfig().liveSocket?.origin ?? null,
  });
}

/** Disabled social API routes return their published error body. Other gated routes return an empty 404. */
function notFound(pathname: string): NextResponse {
  const headers = { "Cache-Control": "no-store" };
  if (!notFoundAnswersJson(pathname)) return new NextResponse(null, { status: 404, headers });
  const response = publicErrorResponse("not_found", "Not found.", 404, { route: "proxy.api.not_found" });
  return new NextResponse(response.body, { status: response.status, headers: response.headers });
}

/**
 * Marks the request a `/@<callsign>` rewrite forwards to the profile page.
 * At worst a client that sends it itself sees the profile under
 * `/crew/<callsign>` instead of being redirected.
 */
const PROFILE_REWRITE_HEADER = "x-blast-profile-rewrite";
const PNL_CARD_PAGE = /^\/card\/pnl\/[^/]+$/;

// Prerendered at build and served from the CDN cache, so their HTML cannot
// carry a per-request nonce: they get the same CSP with 'unsafe-inline'
// instead (`createContentSecurityPolicy`). Only pages built entirely from
// source content belong here; every other page keeps the nonce.
const PRERENDERED_PAGES = new Set(["/privacy", "/terms"]);
const RESERVED_PATH = /^\/(?:api|mission-control|card|coin|launch|presale|sign-in|settings)(?:\/|$)/;
const PUBLIC_ASSET = /^\/_next\/|\.[a-zA-Z0-9]+$/;

function randomNonce(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

/**
 * Whether the page Worker (`apps/edge`) asked for this page with
 * `BLAST_EDGE_SECRET`. The page still gets a random nonce: the Worker
 * replaces it with a fresh one for each visitor. Without the Worker in front,
 * or before the secret is set, this is always false.
 */
function isEdgeRequest(request: NextRequest): boolean {
  const edge = webConfig().edge;
  if (!edge || (request.method !== "GET" && request.method !== "HEAD")) return false;
  if (PRERENDERED_PAGES.has(request.nextUrl.pathname)) return false;
  return edgeKeyMatches(request.headers.get(EDGE_KEY_HEADER), edge.secret);
}

/**
 * Marks an answer for the Worker to stamp, and lets
 * Cloudflare keep it when it is a page (served or rewritten, as Home and
 * `/@<callsign>` are) that sets no cookie for a request that sent none, so the
 * copy is the anonymous page every visitor would get. Redirects and the 404
 * rewrite are stamped but never kept. A page that renders its own 404 still
 * carries the header (the status comes later); the Worker never caches errors.
 */
function markEdgePage(request: NextRequest, response: NextResponse): void {
  response.headers.set(EDGE_PAGE_HEADER, "1");
  const page = response.headers.get("x-middleware-next") === "1" || response.headers.has("x-middleware-rewrite");
  const shared =
    page &&
    response.status === 200 &&
    !response.headers.has("set-cookie") &&
    !request.headers.has("cookie") &&
    !request.headers.has("authorization");
  if (shared) response.headers.set(EDGE_CACHE_HEADER, EDGE_PAGE_CACHE);
}

function applyBrowserSecurity(response: NextResponse, nonce: string | null): NextResponse {
  for (const [name, value] of Object.entries(browserSecurityHeaders(nonce))) {
    response.headers.set(name, value);
  }
  return response;
}

/**
 * After explicit partner requests authenticate and count in their own read
 * boundary, the first-party API gate (docs/security/bot-protection.md) runs:
 * an `/api/*` request without a valid gate cookie, and not on the
 * gate's allowlist, is refused here (401 `gate_required`), so neither a route,
 * a rate-limit write nor the CDN cache sees it. Every page response the proxy
 * answers carries a fresh gate cookie when the request's is missing or
 * older than 30 minutes, except a page the Worker serves from the edge
 * cache: the Worker sets that cookie itself (`apps/edge`).
 */
export function proxy(request: NextRequest) {
  if (isDevSite(request)) {
    return protectDevSite(request, webConfig().devSitePassword, (admitted) => {
      const { pathname } = admitted.nextUrl;
      if (PUBLIC_ASSET.test(pathname) && !RESERVED_PATH.test(pathname)) {
        return NextResponse.next({ request: { headers: admitted.headers } });
      }
      return blastProxy(admitted, false);
    });
  }
  return blastProxy(request);
}

function blastProxy(request: NextRequest, allowEdgeCache = true) {
  // The apex belongs on the canonical host. Answering it here, before anything
  // reads a cookie or a credential, lets the redirect carry a long
  // `Cache-Control`, so a returning visitor spends no round trip on it.
  const canonical = canonicalHostRedirect(
    request.headers.get("host"),
    request.nextUrl.pathname,
    request.nextUrl.search,
    SITE_ORIGIN,
  );
  if (canonical) {
    return NextResponse.redirect(canonical, {
      status: 308,
      headers: { "Cache-Control": `public, max-age=${CANONICAL_REDIRECT_MAX_AGE}` },
    });
  }
  // The dynamic regional route admits these reads before accessing data.
  // Forward the actual credential, never a spoofable authorization marker.
  if (isRegionalPartnerRead(request)) {
    const headers = anonymousPartnerHeaders(request);
    const key = request.headers.get(PARTNER_KEY_HEADER);
    if (key !== null) headers.set(PARTNER_KEY_HEADER, key);
    return applyPartnerBrowserHeaders(NextResponse.next({ request: { headers } }), partnerResponseHeaders(null), false);
  }
  // Explicit partner credentials never fall back to a browser cookie, even
  // when invalid. Authenticate and count before a route or CDN can answer.
  if (isPartnerRequest(request)) return partnerRequest(request);
  const gate = apiGateVerdict(request, { gate: webConfig().gate });
  if (gate.kind === "refuse" || gate.kind === "unavailable") {
    const refusal = gate.kind === "refuse" ? gateRefusalResponse() : gateUnavailableResponse();
    return applyBrowserSecurity(
      new NextResponse(refusal.body, { status: refusal.status, headers: refusal.headers }),
      randomNonce(),
    );
  }
  const edge = allowEdgeCache && gate.kind === "page" && isEdgeRequest(request);
  const response = routeRequest(request, randomNonce());
  const cookie = gate.kind === "page" && !edge ? pageGateCookie(request, { gate: webConfig().gate }) : null;
  if (cookie) response.headers.append("Set-Cookie", cookie);
  const referral = referralCallsign(request.nextUrl.searchParams.get("ref"));
  if (request.method === "GET" && !request.nextUrl.pathname.startsWith("/api/") && referral && response.status < 400) {
    response.cookies.set(REFERRAL_COOKIE, referral, { path: "/", maxAge: REFERRAL_MAX_AGE, secure: true, httpOnly: true, sameSite: "lax" });
    response.headers.set("Cache-Control", "private, no-store");
  }
  if (edge) markEdgePage(request, response);
  return response;
}

function partnerRequest(request: NextRequest): NextResponse {
  const registered = partnerV1Route(request.nextUrl.pathname) !== null;
  const headers = partnerResponseHeaders(null);
  if (registered) headers.set("Allow", "GET, HEAD, OPTIONS");
  const refusal = registered
    ? publicErrorResponse("partner_read_only", "Partner access is read-only.", 405, { headers })
    : publicErrorResponse("partner_read_forbidden", "This endpoint is not available to partners.", 403, { headers });
  return applyPartnerBrowserHeaders(new NextResponse(request.method === "HEAD" ? null : refusal.body, { status: refusal.status, headers: refusal.headers }), headers, true);
}

function pnlCardRedirect(request: NextRequest): NextResponse | null {
  if (!PNL_CARD_PAGE.test(request.nextUrl.pathname) || (request.method !== "GET" && request.method !== "HEAD")) {
    return null;
  }
  // Social crawlers need the card page to read its preview metadata.
  if (userAgent(request).isBot) return null;

  const target = request.nextUrl.clone();
  target.pathname = "/";
  return NextResponse.redirect(target, {
    status: 307,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function routeRequest(request: NextRequest, nonce: string): NextResponse {
  const requestHeaders = new Headers(request.headers);
  // Pages forward request headers to the backend; the Worker's key stays here.
  requestHeaders.delete(EDGE_KEY_HEADER);
  const headers = browserSecurityHeaders(nonce);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", headers["Content-Security-Policy"]);

  const decision = decideMissionControlRoute(
    request.nextUrl.pathname,
    isBlastExperienceEnabled(),
    isSocialEnabled(),
  );
  if (decision === "not-found") {
    return applyBrowserSecurity(notFound(request.nextUrl.pathname), nonce);
  }
  if (decision === "render-not-found") {
    // Send unknown spellings to a fixed page so they cannot resolve to an API handler.
    return applyBrowserSecurity(
      NextResponse.rewrite(new URL("/404", request.url), { status: 404, request: { headers: requestHeaders } }),
      nonce,
    );
  }
  if (decision === "allow" && PRERENDERED_PAGES.has(request.nextUrl.pathname)) {
    return applyBrowserSecurity(NextResponse.next(), null);
  }
  if (decision === "allow") {
    return applyBrowserSecurity(
      pnlCardRedirect(request) ?? NextResponse.next({ request: { headers: requestHeaders } }),
      nonce,
    );
  }
  if (decision === "redirect-profile" && request.headers.get(PROFILE_REWRITE_HEADER) === "1") {
    // The page request behind a `/@<callsign>` rewrite reaches the proxy
    // again under the page's own path: serve it, do not redirect it back.
    return applyBrowserSecurity(NextResponse.next({ request: { headers: requestHeaders } }), nonce);
  }
  if (decision === "redirect-profile" || decision === "rewrite-profile") {
    // `/@<callsign>` is the profile's address (OA-4): the proxy serves the
    // profile page under it, and the page's own `/crew/<callsign>` redirects
    // to it, keeping the query. Temporary (307), since it holds only while
    // the social feed is on.
    const target = request.nextUrl.clone();
    target.pathname = socialProfileTarget(request.nextUrl.pathname)!;
    if (decision === "redirect-profile") {
      return applyBrowserSecurity(NextResponse.redirect(target, 307), nonce);
    }
    requestHeaders.set(PROFILE_REWRITE_HEADER, "1");
    return applyBrowserSecurity(
      NextResponse.rewrite(target, { request: { headers: requestHeaders } }),
      nonce,
    );
  }
  const target = request.nextUrl.clone();
  target.pathname = SOCIAL_ENTRY;
  return applyBrowserSecurity(
    NextResponse.rewrite(target, { request: { headers: requestHeaders } }),
    nonce,
  );
}

export const config: ProxyConfig = {
  // Run the policy on retired Mission URLs and reserved app namespaces even
  // when a path has an extension. Public assets and framework chunks bypass it.
  matcher: [
    "/((?!_next/|.*\\.[a-zA-Z0-9]+$).*)",
    "/api/:path*",
    "/mission-control/:path*",
    "/card/:path*",
    "/coin/:path*",
    "/launch/:path*",
    "/presale/:path*",
    "/sign-in/:path*",
    "/settings/:path*",
    { source: "/:path*", has: [{ type: "host", value: "dev\\.blast\\.fun\\.?" }] },
  ],
};
