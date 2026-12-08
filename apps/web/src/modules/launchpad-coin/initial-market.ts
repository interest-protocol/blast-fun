import "server-only";

import { dehydrate, QueryClient, type DehydratedState } from "@tanstack/react-query";
import { unstable_cache } from "next/cache";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import { PRICE_DEFAULT_POINTS, socialPricesPath, socialPricesResponseSchema } from "@blast/core/web/contracts/prices.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { ingressHeaders } from "@blast/core/modules/backend-api/frontend-ingress.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { createPublicPresaleReader } from "@blast/server/modules/social/presales/public-reads.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { boundedPageText } from "#web/lib/backend-api/private-page-read.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { backendFirstPartyRead } from "#web/modules/partner-api/v1/relay.ts";

const INITIAL_MARKET_TIMEOUT_MS = 1_200;
const MAX_MARKET_BYTES = 1024 * 1024;
const share = processSingleton("web.coin-initial-market", () => createPublicPresaleReader());

export function wantsInitialMarket(headers: Headers, coinPath: string): boolean {
  if (headers.has("next-router-prefetch") || headers.has("next-router-segment-prefetch")) return false;
  if (/\bprefetch\b/i.test(headers.get("sec-purpose") ?? headers.get("purpose") ?? "")) return false;
  if (headers.get("rsc") !== "1") return true;
  try {
    const from = new URL(headers.get("referer") ?? "");
    return decodeURIComponent(from.pathname) !== decodeURIComponent(coinPath);
  } catch {
    return true;
  }
}

async function withinMarketTimeout<T>(read: Promise<T>, remaining: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Initial market read timed out")), remaining);
    });
    return await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const MAX_OUTSTANDING_LOOKUPS = 2;
const MAX_TRACKED_PATHS = 500;
const LOOKUP_WINDOW_MS = 5_000;
type Lookup = Readonly<{ read: Promise<string> }>;
const outstandingLookups = new Map<string, Lookup[]>();

/**
 * A later visit may retry a hung cache lookup, but a path starts at most two
 * lookups per 5 s while earlier ones are unsettled; past that, visits join the
 * newest. Each lookup is forgotten when it settles or 5 s after it started,
 * whichever is first, and at most 500 paths are tracked.
 */
function boundedLookup(path: string, lookup: () => Promise<string>): Promise<string> {
  const open = outstandingLookups.get(path) ?? [];
  const newest = open.at(-1);
  if (newest && open.length >= MAX_OUTSTANDING_LOOKUPS) return newest.read;
  const entry: Lookup = { read: lookup() };
  const forget = () => {
    const left = (outstandingLookups.get(path) ?? []).filter((other) => other !== entry);
    if (left.length > 0) outstandingLookups.set(path, left);
    else outstandingLookups.delete(path);
  };
  const expiry = setTimeout(forget, LOOKUP_WINDOW_MS);
  if (typeof expiry === "object") expiry.unref?.();
  const settle = () => {
    clearTimeout(expiry);
    forget();
  };
  entry.read.then(settle, settle);
  if (open.length === 0 && outstandingLookups.size >= MAX_TRACKED_PATHS) {
    const oldest = outstandingLookups.keys().next().value;
    if (oldest !== undefined) outstandingLookups.delete(oldest);
  }
  outstandingLookups.set(path, [...open, entry]);
  return entry.read;
}

/** One public read's body, shared across viewers by path for 5 s. */
async function sharedRead(path: string, ingress: Headers): Promise<string> {
  const cached = unstable_cache(async () => {
    const response = await backendFirstPartyRead(new Request(new URL(path, SITE_ORIGIN), {
      headers: ingress,
      signal: AbortSignal.timeout(INITIAL_MARKET_TIMEOUT_MS),
    }));
    return boundedPageText(response, MAX_MARKET_BYTES, "Initial market read unavailable");
  }, ["coin-initial-market", path], { revalidate: 5 });
  // Bound the cache lookup as well as its loader, so a stuck entry can be retried on a later visit.
  return share(path, () => withinMarketTimeout(boundedLookup(path, cached), INITIAL_MARKET_TIMEOUT_MS), 0);
}

/** The same public reads the tab uses, shared across viewers by market path and query. */
export function initialMarketDependencies(expected: ExpectedDeployment | null, requestHeaders: Headers) {
  const deadline = performance.now() + INITIAL_MARKET_TIMEOUT_MS;
  const ingress = ingressHeaders(requestHeaders);
  const fetcher: typeof fetch = async (input) => {
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error("Initial market read timed out");
    // The chart ranges and activity share one visit budget. Other visits may still need the shared read.
    const body = await withinMarketTimeout(sharedRead(String(input), ingress), remaining);
    return new Response(body, { headers: { "content-type": "application/json" } });
  };
  return { ...browserMarketDependencies(expected, fetcher), timeoutMs: INITIAL_MARKET_TIMEOUT_MS };
}

/**
 * The quote coin's price as the browser's own rate read (`priceQuery`, coin, 1h) would cache it, from that read's
 * answer, or nothing when the answer has no entry for it. The page's market cap and dollar price then paint with
 * the first HTML instead of after the browser's read.
 */
export function quoteRateSeed(quoteType: string, body: unknown, updatedAt: number): DehydratedState | null {
  const type = quotePriceType(quoteType);
  const parsed = socialPricesResponseSchema.safeParse(body);
  const entry = parsed.success ? parsed.data.prices.find((price) => price.coin_type === type) : undefined;
  if (!entry) return null;
  const client = new QueryClient();
  client.setQueryData(queryKeys.prices.history(`coin:${type}`, "1h"), entry, { updatedAt });
  return dehydrate(client);
}

/** The quote coin's rate for the first paint, read once per path every 5 s for all viewers; nothing when the read fails. */
export async function initialQuoteRate(quoteType: string | null, requestHeaders: Headers): Promise<DehydratedState | null> {
  if (!quoteType) return null;
  const path = socialPricesPath({ coins: [quotePriceType(quoteType)], window: "1h", points: PRICE_DEFAULT_POINTS });
  try {
    return quoteRateSeed(quoteType, JSON.parse(await sharedRead(path, ingressHeaders(requestHeaders))), Date.now());
  } catch {
    return null;
  }
}
