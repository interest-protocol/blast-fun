import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { SOCIAL_PAGE_PATHS } from "@blast/core/lib/social-page-routes.ts";
import { staleSession, usesBrowserSession } from "#web/lib/browser-session.ts";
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
  MISSING_PAGE,
  type MissionControlRouteDecision,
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
import { securityHeaders, type SameOriginFraming } from "#web/lib/web-security/browser-policy.ts";
import { catalogFraming } from "#web/components/blast-ui/kit/catalog/enabled.ts";
import { isDevSite, protectDevSite } from "#web/lib/web-security/dev-site-access.ts";
import {
  anonymousRequestHeaders,
  isAnonymousPageRequest,
  pageRequestKind,
  pageCacheFamily,
} from "#web/lib/web-security/page-cache.ts";
import { SHARED_PAGE_PREFIX, sharedPagePublicPath, sharedPageTwin } from "#web/lib/web-security/shared-page-path.ts";
import { phoneDocument } from "#web/lib/phone-document.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { isGuestCoinRead } from "#web/lib/web-security/guest-coin-reads.ts";
import { GUEST_READ_HEADER } from "@blast/core/modules/backend-api/guest-read.ts";
import { isPartnerRequest, partnerResponseHeaders, PARTNER_KEY_HEADER } from "@blast/core/modules/backend-api/partner-http.ts";
import { anonymousPartnerHeaders } from "@blast/server/modules/partner-api/v1/response.ts";
import { applyPartnerBrowserHeaders } from "#web/lib/web-security/partner-response.ts";
import { partnerV1Route, isRegionalPartnerRead } from "@blast/server/modules/partner-api/v1/paths.ts";

/**
 * `nonce: null` for the prerendered pages (`PRERENDERED_PAGES`) and the shared
 * page copies (`sharedPageAnswer`), which the CDN serves without one.
 */
function browserSecurityHeaders(nonce: string | null, framing: SameOriginFraming | null = null): Readonly<Record<string, string>> {
  return securityHeaders({
    nonce,
    framing,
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

function applyBrowserSecurity(response: NextResponse, nonce: string | null, framing: SameOriginFraming | null = null): NextResponse {
  for (const [name, value] of Object.entries(browserSecurityHeaders(nonce, framing))) {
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
 * older than 30 minutes.
 */
export function proxy(request: NextRequest) {
  if (isDevSite(request)) {
    return protectDevSite(request, webConfig().devSitePassword, (admitted) => {
      const { pathname } = admitted.nextUrl;
      if (PUBLIC_ASSET.test(pathname) && !RESERVED_PATH.test(pathname)) {
        return NextResponse.next({ request: { headers: admitted.headers } });
      }
      return blastProxy(admitted);
    });
  }
  return blastProxy(request);
}

function blastProxy(request: NextRequest) {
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
  if (usesBrowserSession(request.nextUrl.pathname) && staleSession(request.headers, request.method)) {
    const refusal = publicErrorResponse("unauthorized", "Session changed. Reload Blast.", 401, { headers: { "Cache-Control": "private, no-store" } });
    return applyBrowserSecurity(new NextResponse(refusal.body, { status: 401, headers: refusal.headers }), randomNonce());
  }
  const response = routeRequest(request, randomNonce());
  const cookie = gate.kind === "page" ? pageGateCookie(request, { gate: webConfig().gate }) : null;
  if (cookie) response.headers.append("Set-Cookie", cookie);
  const referral = referralCallsign(request.nextUrl.searchParams.get("ref"));
  if (request.method === "GET" && !request.nextUrl.pathname.startsWith("/api/") && referral && response.status < 400) {
    response.cookies.set(REFERRAL_COOKIE, referral, { path: "/", maxAge: REFERRAL_MAX_AGE, secure: true, httpOnly: true, sameSite: "lax" });
    response.headers.set("Cache-Control", "private, no-store");
  }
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

/** Decisions that serve a public page under the address the visitor asked for. */
const PAGE_DECISIONS: ReadonlySet<MissionControlRouteDecision> = new Set(["allow", "rewrite-social", "rewrite-profile"]);

/**
 * Shared page copies (docs/security/page-cache.md). An anonymous request for
 * a page whose family is switched on goes to the family's stored twin, with
 * only allowlisted request headers and the nonce-free policy (a stored page
 * cannot carry a per-visit nonce). The twins' internal addresses answer 404
 * unless the request would have been sent there anyway, so it does not
 * matter whether a rewrite re-enters the proxy. Null: today's routing.
 */
function sharedPageAnswer(request: NextRequest): NextResponse | "render-not-found" | null {
  const { pathname, search } = request.nextUrl;
  const internal = pathname === SHARED_PAGE_PREFIX || pathname.startsWith(`${SHARED_PAGE_PREFIX}/`);
  const publicPath = internal ? sharedPagePublicPath(pathname) : pathname;
  const family = publicPath === null ? null : pageCacheFamily(publicPath);
  const page = family !== null && PAGE_DECISIONS.has(
    decideMissionControlRoute(publicPath!, isBlastExperienceEnabled(), isSocialEnabled()),
  );
  const anonymous = page && isAnonymousPageRequest({ method: request.method, search, headers: request.headers });
  if (page && !internal) {
    // The anonymous share, by family, measured before any family is switched on.
    observeMetric("page_cache.eligible", {
      family: family!,
      eligible: anonymous,
      kind: pageRequestKind(request.headers),
    }, { sampleRate: 0.1 });
  }
  const twin = anonymous ? sharedPageTwin(publicPath!, phoneDocument(request.headers) ? "phone" : "wide") : null;
  if (twin !== null && webConfig().pageCache.has(family!)) {
    const forwarded = { request: { headers: anonymousRequestHeaders(request.headers) } };
    if (internal) return applyBrowserSecurity(NextResponse.next(forwarded), null);
    const target = request.nextUrl.clone();
    target.pathname = twin;
    return applyBrowserSecurity(NextResponse.rewrite(target, forwarded), null);
  }
  return internal ? "render-not-found" : null;
}

// Defer only the account header of a plain public wallet document.
// Keep server identity on redirects, no-script reloads and client transitions.
function markWalletDocument(request: NextRequest, headers: Headers) {
  const { pathname, search } = request.nextUrl;
  const prefix = SOCIAL_PAGE_PATHS.wallet + "/";
  if (request.method !== "GET" || search || !pathname.startsWith(prefix)) return;
  if (pageRequestKind(headers) !== "document" || headers.has("rsc")) return;
  const address = pathname.slice(prefix.length);
  if (isSuiAddress(address)) headers.set("x-blast-wallet-document", "1");
}

/** A client's own word on whether it is a guest is never forwarded. */
function markGuest(request: NextRequest, headers: Headers): void {
  if (isGuestCoinRead(request, webConfig().gate)) headers.set(GUEST_READ_HEADER, "1");
  else headers.delete(GUEST_READ_HEADER);
}

function routeRequest(request: NextRequest, nonce: string): NextResponse {
  if ((request.nextUrl.pathname === "/telegram" || request.nextUrl.pathname === "/api/social/telegram") && !webConfig().telegramEnabled) {
    return applyBrowserSecurity(notFound(request.nextUrl.pathname), nonce);
  }
  const shared = sharedPageAnswer(request);
  if (shared instanceof NextResponse) return shared;
  const requestHeaders = new Headers(request.headers);
  // Only the proxy's own profile rewrite sets the marker; a client-sent one is never forwarded.
  requestHeaders.delete(PROFILE_REWRITE_HEADER);
  requestHeaders.delete("x-blast-home-document");
  requestHeaders.delete("x-blast-wallet-document");
  markGuest(request, requestHeaders);
  const plainHeaders = new Headers(requestHeaders);
  // The dev component catalog sits in the retired `/dev` namespace, which
  // stays not-found wherever the catalog is off (production).
  const framing = catalogFraming(request.nextUrl.pathname, webConfig().catalog);
  const headers = browserSecurityHeaders(nonce, framing);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", headers["Content-Security-Policy"]);
  if (framing !== null) {
    return applyBrowserSecurity(NextResponse.next({ request: { headers: requestHeaders } }), nonce, framing);
  }

  // A twin address asked for by anyone the proxy would not send there gets the 404 page.
  const decision = shared ?? decideMissionControlRoute(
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
      NextResponse.rewrite(new URL(MISSING_PAGE, request.url), { status: 404, request: { headers: requestHeaders } }),
      nonce,
    );
  }
  if (decision === "allow" && PRERENDERED_PAGES.has(request.nextUrl.pathname)) {
    return applyBrowserSecurity(NextResponse.next({ request: { headers: plainHeaders } }), null);
  }
  if (decision === "allow") {
    markWalletDocument(request, requestHeaders);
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
  return rewriteHome(request, requestHeaders, nonce);
}

function rewriteHome(request: NextRequest, requestHeaders: Headers, nonce: string): NextResponse {
  const target = request.nextUrl.clone();
  target.pathname = SOCIAL_ENTRY;
  // Only a plain Home document can use the strip's fixed no-script URL.
  if (!target.search && !requestHeaders.has("rsc")) requestHeaders.set("x-blast-home-document", "1");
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
    // A twin's flight payload (`.rsc`) has an extension; it answers 404 like the twin.
    "/shared-page/:path*",
    "/launch/:path*",
    "/presale/:path*",
    "/sign-in/:path*",
    "/settings/:path*",
    { source: "/:path*", has: [{ type: "host", value: "dev\\.blast\\.fun\\.?" }] },
  ],
};
