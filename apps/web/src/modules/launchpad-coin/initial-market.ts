import "server-only";

import { dehydrate, QueryClient, type DehydratedState } from "@tanstack/react-query";
import { unstable_cache } from "next/cache";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import { PRICE_DEFAULT_POINTS, socialPricesPath, socialPricesResponseSchema } from "@blast/core/web/contracts/prices.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { ingressHeaders } from "@blast/core/modules/backend-api/frontend-ingress.ts";
import { WORKLOAD_ROUTES } from "@blast/core/modules/read-routing/resources.ts";
import { CANDLE_INTERVALS, parsePoolCandlePage, parsePoolTradesPage } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { parseInfraProvenance, type ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { createPublicPresaleReader } from "@blast/server/modules/social/presales/public-reads.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { boundedPageText } from "#web/lib/backend-api/private-page-read.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { backendFirstPartyRead } from "#web/modules/partner-api/v1/relay.ts";
import { readSocialAnswer } from "#web/components/social/social-api.ts";

const INITIAL_MARKET_TIMEOUT_MS = 1_200;
// Only the optional USD seed blocks the page. A late shared read can still warm
// the cache for other visitors while this browser follows its usual price query.
const QUOTE_SEED_BUDGET_MS = 150;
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

export async function withinMarketTimeout<T>(read: Promise<T>, remaining: number): Promise<T> {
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

const MAX_LOOKUPS_PER_PATH = 2;
const MAX_LOOKUPS = 50;
/** A lookup still running after this is written off, so a stall that ended can be seen. */
const ABANDON_LOOKUP_MS = 30_000;
/** Written-off lookups the process tolerates; past this the seed stays off until they end. */
const MAX_ABANDONED = MAX_LOOKUPS;
const runningLookups = new Map<string, number>();
let runningTotal = 0;
let abandonedTotal = 0;

/**
 * A later visit may retry a hung cache lookup, but each path runs at most two
 * lookups and the process at most 50 at once. Past that a visit skips the seed
 * at once and the page loads its market in the browser, so a stalled cache
 * costs neither more work nor the visit's wait. A lookup still running after
 * 30 s gives its slot back, so the seed recovers once the cache does; at most
 * 50 such lookups are ever written off, so a stall that never ends keeps the
 * work at 100 lookups at most.
 */
function boundedLookup<T>(path: string, lookup: () => Promise<T>): Promise<T> {
  const running = runningLookups.get(path) ?? 0;
  if (running >= MAX_LOOKUPS_PER_PATH || runningTotal >= MAX_LOOKUPS) {
    return Promise.reject(new Error("Initial market cache is busy"));
  }
  runningLookups.set(path, running + 1);
  runningTotal += 1;
  let held = true;
  const freeSlot = () => {
    held = false;
    runningTotal -= 1;
    const left = (runningLookups.get(path) ?? 1) - 1;
    if (left > 0) runningLookups.set(path, left);
    else runningLookups.delete(path);
  };
  let abandoned = false;
  let abandon: ReturnType<typeof setTimeout>;
  const arm = () => {
    abandon = setTimeout(() => {
      if (!held) return;
      // The write-off allowance is full: look again later, once older lookups may have ended.
      if (abandonedTotal >= MAX_ABANDONED) return arm();
      abandoned = true;
      abandonedTotal += 1;
      console.warn("[coin-initial-market] cache lookup abandoned", { path, abandonedTotal });
      freeSlot();
    }, ABANDON_LOOKUP_MS);
    abandon.unref?.();
  };
  arm();
  const settle = () => {
    clearTimeout(abandon);
    if (abandoned) abandonedTotal -= 1;
    else if (held) freeSlot();
  };
  const read = lookup();
  read.then(settle, settle);
  return read;
}

// A quiet coin can sit in the server cache past the chart's proof lifetime. Give the
// refresh Next already started a short head start over a second read from the browser.
const CHART_REFRESH_BUDGET_MS = 150;
async function refreshedChart(path: string, cached: string, pending: Promise<string>): Promise<string> {
  const match = /^\/api\/launchpad\/market\/pools\/([^/]+)\/([^/]+)\/(candles|trades)\?/.exec(path);
  if (!match) return cached;
  const maxLag = WORKLOAD_ROUTES.market.maxLagMs;
  try {
    const previous = parseInfraProvenance(JSON.parse(cached).provenance);
    if (previous.timestampMs === null || previous.checkpoint === null ||
        Date.now() - previous.timestampMs < maxLag) return cached;
    const updated = await withinMarketTimeout(pending, CHART_REFRESH_BUDGET_MS);
    const body = JSON.parse(updated);
    const next = parseInfraProvenance(body.provenance);
    if (next.network !== previous.network || next.deployment !== previous.deployment ||
        next.checkpoint === null || next.checkpoint < previous.checkpoint ||
        next.timestampMs === null || next.lagMs === null || Math.max(Date.now() - next.timestampMs, next.lagMs) >= maxLag) return cached;
    const pool = `${match[1]}:${match[2]}`;
    if (match[3] === "candles") {
      const interval = new URL(path, SITE_ORIGIN).searchParams.get("interval");
      const requested = CANDLE_INTERVALS.find(value => value === interval);
      if (!requested) return cached;
      parsePoolCandlePage(pool, requested, body);
    } else parsePoolTradesPage(pool, body);
    return updated;
  } catch {
    // Preserve inspectable history. The browser marks it delayed and recovers as usual.
    return cached;
  }
}

// Keep a refusal out of the successful body cache. The activity reader needs
// this exact status to retry an older relay without the optional flags (fees, label reasons, dollars).
class UnsupportedActivityQuery extends Error {}

/** One public read's body, shared across viewers by path for 5 s. */
async function sharedRead(path: string, ingress: Headers): Promise<{ body: string; refresh?: Promise<string> }> {
  const load = async () => {
    const response = await backendFirstPartyRead(new Request(new URL(path, SITE_ORIGIN), {
      headers: ingress,
      signal: AbortSignal.timeout(INITIAL_MARKET_TIMEOUT_MS),
    }));
    if (response.status === 400 && path.includes("/activity?") && /[?&](trade_fees|label_reasons|volume_usd)=true/.test(path)) {
      const body = await boundedPageText(new Response(response.body), 4096, "Invalid market error");
      const refusal = JSON.parse(body);
      if (refusal?.error?.code === "invalid_parameter") throw new UnsupportedActivityQuery(body);
      throw new Error("Initial market read unavailable");
    }
    return boundedPageText(response, MAX_MARKET_BYTES, "Initial market read unavailable");
  };
  let pending: Promise<string> | undefined;
  let loaded: string | undefined;
  const cached = unstable_cache(async () => {
    pending = load();
    loaded = await pending;
    return loaded;
  }, ["coin-initial-market", path], { revalidate: 5 });
  const lookup = async () => {
    const body = await cached();
    // Only join an actual background revalidation. A hit or a cold fill needs no extra work.
    return pending && body !== loaded ? { body, refresh: refreshedChart(path, body, pending) } : { body };
  };
  // Bound the cache lookup as well as its loader, so a stuck entry can be retried on a later visit.
  return share(path, () => withinMarketTimeout(boundedLookup(path, lookup), INITIAL_MARKET_TIMEOUT_MS), 0);
}

/** The same public reads the tab uses, shared across viewers by market path and query. */
export function initialMarketDependencies(expected: ExpectedDeployment | null, requestHeaders: Headers) {
  const deadline = performance.now() + INITIAL_MARKET_TIMEOUT_MS;
  const ingress = ingressHeaders(requestHeaders);
  const fetcher: typeof fetch = async (input) => {
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error("Initial market read timed out");
    // The chart ranges and activity share one visit budget. Other visits may still need the shared read.
    const seed = await withinMarketTimeout(sharedRead(String(input), ingress), remaining).catch(error => {
      if (error instanceof UnsupportedActivityQuery) return new Response(error.message, { status: 400, headers: { "content-type": "application/json" } });
      throw error;
    });
    if (seed instanceof Response) return seed;
    // Each viewer has a different deadline. Never spend the last part of it waiting
    // for an optional refresh when we already have history to display.
    const body = seed.refresh && deadline - performance.now() > CHART_REFRESH_BUDGET_MS + 10
      ? await seed.refresh : seed.body;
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
  const parsed = readSocialAnswer(socialPricesResponseSchema, body);
  const entry = parsed ? parsed.data.prices.find((price) => price.coin_type === type) : undefined;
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
    const { body } = await withinMarketTimeout(sharedRead(path, ingressHeaders(requestHeaders)), QUOTE_SEED_BUDGET_MS);
    return quoteRateSeed(quoteType, JSON.parse(body), Date.now());
  } catch {
    return null;
  }
}
