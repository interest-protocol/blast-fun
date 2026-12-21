import { z } from "zod";
import { COIN_TYPE, SUI_OBJECT_ID_SOURCE } from "@blast/core/lib/sui/ids.ts";
import { coreCoin, isStandalonePool, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";

const cetus = z.string().regex(new RegExp("^cetus:" + SUI_OBJECT_ID_SOURCE + "$"));
const registration = z.strictObject({
  coinType: z.string().regex(COIN_TYPE),
  symbol: z.string().regex(/^[A-Za-z0-9_]{1,24}$/),
  name: z.string().trim().min(1).max(64),
  logoUrl: z.string().url().max(512).startsWith("https://"),
  decimals: z.number().int().min(0).max(18),
  poolKey: cetus,
  additionalTapePool: cetus.optional(),
  trackingStartedAtMs: z.number().int().positive().safe(),
});

/** One operator-verified SUI pair ahead of catalog publication. No request may supply metadata or a pool id. */
export function exactPoolRegistration(raw: string | undefined) {
  if (!raw?.trim()) return undefined;
  try {
    const coin = registration.parse(JSON.parse(raw));
    // The catalog takes over at release, even if the temporary setting is still present.
    if (coreCoin(coin.coinType)) return undefined;
    if (coin.poolKey !== coin.additionalTapePool && !isStandalonePool(coin.poolKey)
      && (!coin.additionalTapePool || !isStandalonePool(coin.additionalTapePool))) {
      return { ...coin, quote: SUI_POOL_QUOTE };
    }
  } catch {
    // Don't include raw configuration in startup errors.
  }
  throw new Error("Invalid BLAST_EXACT_POOL_JSON");
}

const marketPairs = z.array(registration.pick({ coinType: true, poolKey: true, decimals: true })).max(2);

/** Market data only. No listing, search result, or secondary trade pool. */
export function previewMarkets(raw: string | undefined) {
  if (!raw?.trim()) return [];
  try {
    const pairs = marketPairs.parse(JSON.parse(raw));
    const unique = new Set(pairs.map((pair) => pair.coinType)).size === pairs.length
      && new Set(pairs.map((pair) => pair.poolKey)).size === pairs.length;
    const pending = pairs.filter((pair) => !coreCoin(pair.coinType));
    if (unique && pending.every((pair) => !isStandalonePool(pair.poolKey))) {
      return pending.map((pair) => ({ ...pair, quote: SUI_POOL_QUOTE, preview: true as const }));
    }
  } catch {
    // Do not echo server configuration.
  }
  throw new Error("Invalid BLAST_PREVIEW_MARKETS_JSON");
}
