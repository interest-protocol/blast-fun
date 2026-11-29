import { MINIMUM_SECRET_LENGTH } from "@blast/core/lib/config/secret.ts";
import { canonicalAddress } from "@blast/core/lib/web-security/ingress.ts";
import { CLOUDFLARE_ADDRESS_HEADER, CLOUDFLARE_KEY_HEADER, isCloudflareSecret } from "@blast/core/modules/backend-api/frontend-ingress.ts";
import { GATE_COOKIE_NAME, GATE_COOKIE_NAME_INSECURE } from "@blast/core/lib/web-security/api-gate-protocol.ts";
import { EDGE_CACHE_HEADER, EDGE_KEY_HEADER, EDGE_PAGE_HEADER } from "@blast/core/lib/web-security/edge-page.ts";
import { pageGateSetCookie, rotatingGateKeys } from "@blast/core/lib/web-security/gate-cookie.ts";
import { shouldServeStreamingMetadata } from "next/dist/server/lib/streaming-metadata.js";
import { freshNonce, fromFirstCopy, policyNonces, stamped, type Tally } from "./stamp.ts";

/**
 * The page Worker in front of www.blast.fun (docs/security/edge-pages.md).
 *
 * An anonymous page load is fetched without cookies and with the edge key, so
 * the web proxy sets no gate cookie and Cloudflare may keep one copy, policy
 * and body together, for everyone. On the way out, hit or miss, the nonce
 * that render made (read from its policy) becomes a nonce made for this load
 * in every header and the whole body, and the visitor gets the gate cookie
 * the proxy would have set. Everything else goes to the origin untouched.
 */

export type Env = Readonly<{
  BLAST_PAGE_ORIGIN?: string;
  BLAST_EDGE_SECRET?: string;
  BLAST_GATE_SECRET?: string;
  BLAST_GATE_SECRET_PREVIOUS?: string;
  BLAST_CLOUDFLARE_SECRET?: string;
}>;

/** Cloudflare's per-subrequest cache controls (all plans). */
type EdgeInit = RequestInit & {
  cf?: Readonly<{ cacheEverything: boolean; cacheTtlByStatus: Readonly<Record<string, number>> }>;
};
export type Origin = (request: Request, init?: EdgeInit) => Promise<Response>;

/** Cookies that never change what a page renders: the gate's own, and Cloudflare's bot cookies. */
const NEUTRAL_COOKIES = new Set([GATE_COOKIE_NAME, GATE_COOKIE_NAME_INSECURE, "__cf_bm", "cf_clearance", "_cfuvid"]);
/** Request headers that ask Next for router data rather than a page. */
const ROUTER_HEADERS = ["rsc", "next-router-prefetch", "next-router-state-tree", "next-router-segment-prefetch"];
/**
 * The only visitor headers a shared request carries. None is in the cache
 * key, so any other header the render reads (a prefetch hint, an internal
 * rewrite marker, a validator that lets a 304 skip the stamp) could shape the
 * copy everyone gets.
 */
const SHARED_REQUEST_HEADERS = ["accept", "user-agent"];
/** Asset-like paths: the proxy skips most of them (its matcher), and none is a page worth sharing. */
const ASSET_PATH = /\.[A-Za-z0-9]+$/;
/** The shortest rendered nonce we will copy the length of: 22 base64url characters carry 128 bits. */
const MINIMUM_NONCE_LENGTH = 22;
/** Cache what the origin marks cacheable (`Cloudflare-CDN-Cache-Control`); never a redirect or an error. */
const SHARED_CACHE = { cacheEverything: true, cacheTtlByStatus: { "300-599": -1 } } as const;
const TEXT_HTML = /^text\/html\b/i;

function cookieNames(header: string | null): string[] {
  return (header ?? "")
    .split(";")
    .map((part) => part.split("=", 1)[0]!.trim())
    .filter((name) => name !== "");
}

function configured(env: Env): env is Env & { BLAST_EDGE_SECRET: string; BLAST_GATE_SECRET: string } {
  return (env.BLAST_EDGE_SECRET?.length ?? 0) >= MINIMUM_SECRET_LENGTH && (env.BLAST_GATE_SECRET?.length ?? 0) >= MINIMUM_SECRET_LENGTH;
}

/** A page load that renders the same for every visitor: anonymous, for HTML, not router data. */
export function isSharedPageLoad(request: Request): boolean {
  const url = new URL(request.url);
  // The shared request carries the edge key, which must never travel in clear text.
  if (url.protocol !== "https:") return false;
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (!(request.headers.get("accept") ?? "").includes("text/html")) return false;
  if (ROUTER_HEADERS.some((name) => request.headers.has(name))) return false;
  if (url.searchParams.has("_rsc") || ASSET_PATH.test(url.pathname)) return false;
  if (request.headers.has("authorization")) return false;
  // Next renders link-preview bots a different page (metadata held in <head>,
  // not streamed) by User-Agent, which is not in the cache key. Using Next's
  // own test keeps both sides in step; the web app sets no `htmlLimitedBots`.
  if (!shouldServeStreamingMetadata(request.headers.get("user-agent") ?? "", undefined)) return false;
  return cookieNames(request.headers.get("cookie")).every((name) => NEUTRAL_COOKIES.has(name));
}

function refused(reason: string, path: string): Response {
  console.error(JSON.stringify({ event: "edge.page.refused", reason, path }));
  return new Response("Bad gateway", { status: 502, headers: { "cache-control": "no-store", "content-type": "text/plain" } });
}

/** Why a policy's nonces cannot be stamped, or null when they can. A page must carry one. */
function policyProblem(nonces: readonly string[], page: boolean): string | null {
  if (nonces.length > 1) return "several nonces";
  if (nonces.length === 0) return page ? "no nonce" : null;
  return nonces[0]!.length < MINIMUM_NONCE_LENGTH ? "short nonce" : null;
}

export async function handle(request: Request, env: Env, origin: Origin = fetch): Promise<Response> {
  const url = new URL(request.url);
  // Both origin keys are scoped to the configured HTTPS origin.
  const toPageOrigin = url.protocol === "https:" && url.origin === env.BLAST_PAGE_ORIGIN;
  const share = toPageOrigin && configured(env) && isSharedPageLoad(request);
  const headers = new Headers(share ? undefined : request.headers);
  headers.delete(EDGE_KEY_HEADER);
  headers.delete(CLOUDFLARE_KEY_HEADER);

  if (toPageOrigin && env.BLAST_CLOUDFLARE_SECRET) {
    if (!isCloudflareSecret(env.BLAST_CLOUDFLARE_SECRET)) return refused("invalid Cloudflare binding", url.pathname);
    const address = canonicalAddress(request.headers.get(CLOUDFLARE_ADDRESS_HEADER));
    if (address === null) return refused("missing Cloudflare visitor address", url.pathname);
    headers.set(CLOUDFLARE_KEY_HEADER, env.BLAST_CLOUDFLARE_SECRET);
    headers.set(CLOUDFLARE_ADDRESS_HEADER, address);
    // Cloudflare derives CF-Connecting-IP from x-real-ip on same-zone subrequests.
    headers.set("x-real-ip", address);
  }

  // Cloudflare follows redirects with every header when redirect mode is "follow".
  if (!share) return origin(new Request(request, { headers, redirect: "manual" }));

  headers.set(EDGE_KEY_HEADER, env.BLAST_EDGE_SECRET);
  for (const name of SHARED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const answer = await origin(new Request(request.url, { method: request.method, headers, redirect: "manual" }), {
    cf: SHARED_CACHE,
  });
  return stampPage(request, answer, env, url.pathname);
}

async function stampPage(
  request: Request,
  answer: Response,
  env: Env & { BLAST_GATE_SECRET: string },
  path: string,
): Promise<Response> {
  if (!answer.headers.has(EDGE_PAGE_HEADER)) {
    // The origin does not know the key: it rendered with its own nonce and set its own gate cookie.
    console.error(JSON.stringify({ event: "edge.page.unmarked", path }));
    return answer;
  }

  const nonces = policyNonces(answer.headers.get("content-security-policy"));
  const html = TEXT_HTML.test(answer.headers.get("content-type") ?? "");
  const problem = policyProblem(nonces, html && answer.ok);
  if (problem !== null) return refused(problem, path);

  const tally: Tally = { copies: 0 };
  const swap = nonces.length === 0 ? null : { from: nonces[0]!, to: freshNonce(nonces[0]!), tally };
  let response = stamped(answer, swap, [EDGE_PAGE_HEADER, EDGE_CACHE_HEADER]);
  if (html && answer.ok && response.body !== null) {
    const page = await fromFirstCopy(response, tally);
    if (page === null) return refused("nonce missing from body", path);
    response = page;
  }
  const previous = env.BLAST_GATE_SECRET_PREVIOUS ?? "";
  const keys = rotatingGateKeys(env.BLAST_GATE_SECRET, previous.length >= MINIMUM_SECRET_LENGTH ? previous : null);
  const gate = pageGateSetCookie(request, keys);
  if (gate !== null) response.headers.append("set-cookie", gate);
  return response;
}

export default { fetch: (request: Request, env: Env) => handle(request, env) };
