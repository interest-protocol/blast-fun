import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The contract between the web proxy and the page Worker (`apps/edge`) that
 * lets Cloudflare cache one copy of a page while every visitor still gets a
 * nonce of their own (docs/security/edge-pages.md).
 *
 * The Worker asks for a page with `EDGE_KEY_HEADER` set to `BLAST_EDGE_SECRET`
 * and no cookies. The proxy renders it as usual, with a random nonce of its
 * own, but sets no gate cookie and marks the answer with `EDGE_PAGE_HEADER`,
 * so Cloudflare may keep the HTML and its Content-Security-Policy together.
 * Before any copy leaves Cloudflare, the Worker reads that render's nonce
 * from the policy and replaces it with a fresh one in every header and the
 * whole body. The render's nonce never reaches a browser, and nothing written
 * before the render can know it.
 */

/** Request header: the Worker's proof that it will stamp the answer. */
export const EDGE_KEY_HEADER = "x-blast-edge-key";
/** Response header: the proxy rendered this answer for the Worker to stamp, and set no gate cookie. */
export const EDGE_PAGE_HEADER = "x-blast-edge-page";
/** Cloudflare's own cache header: Cloudflare reads it before `Cache-Control`; Vercel and browsers ignore it. */
export const EDGE_CACHE_HEADER = "Cloudflare-CDN-Cache-Control";
/** Public discovery's edge freshness (docs/architecture/latency-and-capacity.md). */
export const EDGE_PAGE_CACHE = "max-age=10, stale-while-revalidate=20";

/** Whether `presented` is `secret`, compared in constant time whatever its length. */
export function edgeKeyMatches(presented: string | null, secret: string): boolean {
  if (presented === null) return false;
  const digest = (value: string) => createHmac("sha256", "blast-edge-key:v1").update(value).digest();
  return timingSafeEqual(digest(presented), digest(secret));
}

