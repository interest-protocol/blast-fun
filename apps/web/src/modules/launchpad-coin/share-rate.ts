import "server-only";

import { LRUCache } from "lru-cache";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import { PRICE_DEFAULT_POINTS, socialPricesPath, socialPricesResponseSchema } from "@blast/core/web/contracts/prices.ts";
import { SingleFlight } from "@blast/server/modules/mission-control/card-images/single-flight.ts";
import { boundedPageText } from "#web/lib/backend-api/private-page-read.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { backendSharedPageRead } from "#web/modules/partner-api/v1/relay.ts";
import { parseSocialResponse } from "#web/components/social/social-api.ts";

/**
 * A quote coin's dollar rate for a shared image: `rate` is USD per whole quote coin, or null when the prices read has
 * no fresh entry for it (the image then states values in the quote coin, as the coin page does). `known` is false
 * when the read itself failed, so the caller does not store an image that left out a figure it could have had.
 */
export type ShareRate = Readonly<{ rate: string | null; known: boolean }>;

const RATE_TTL_MS = 60_000;
// An unknown rate (failed read, stale price) is retried after this, not on every render.
const UNKNOWN_TTL_MS = 15_000;
const READ_TIMEOUT_MS = 2_000;
const MAX_BYTES = 256 * 1024;
const rates = new LRUCache<string, ShareRate>({ max: 64, ttl: RATE_TTL_MS });
const flights = new SingleFlight<ShareRate>();

/** The same public prices read the coin page's first paint uses (coin, 1h), once a minute per quote coin per process. */
export async function shareQuoteRate(quoteType: string | null, now = Date.now): Promise<ShareRate> {
  if (!quoteType) return { rate: null, known: true };
  const type = quotePriceType(quoteType);
  return rates.get(type) ?? flights.run(type, async () => {
    const rate = await readRate(type, now).catch((): ShareRate => ({ rate: null, known: false }));
    rates.set(type, rate, rate.known ? undefined : { ttl: UNKNOWN_TTL_MS });
    return rate;
  }).promise;
}

async function readRate(type: string, now: () => number): Promise<ShareRate> {
  const path = socialPricesPath({ coins: [type], window: "1h", points: PRICE_DEFAULT_POINTS });
  const response = await backendSharedPageRead(new Request(new URL(path, SITE_ORIGIN), { signal: AbortSignal.timeout(READ_TIMEOUT_MS) }));
  return rateFromPrices(JSON.parse(await boundedPageText(response, MAX_BYTES, "Quote rate unavailable")), type, now());
}

/** The quote's rate from a prices answer: its fresh dollar price, none when it has no entry, unknown when stale or malformed. */
export function rateFromPrices(body: unknown, type: string, now: number): ShareRate {
  const parsed = parseSocialResponse(socialPricesResponseSchema, body);
  if (!parsed) return { rate: null, known: false };
  const entry = parsed.data.prices.find((price) => price.coin_type === type);
  if (!entry) return { rate: null, known: true };
  const price = entry.price_usd && Number(entry.price_usd) > 0 ? entry.price_usd : null;
  if (!price) return { rate: null, known: true };
  // A stale price is no rate on the coin page either; a later render may find a fresh one.
  const fresh = entry.price_as_of_ms !== undefined && now - entry.price_as_of_ms < PORTFOLIO_PRICE_MAX_AGE_MS;
  return fresh ? { rate: price, known: true } : { rate: null, known: false };
}
