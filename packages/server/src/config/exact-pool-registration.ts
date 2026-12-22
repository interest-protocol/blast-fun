import { z } from "zod";
import { COIN_TYPE, SUI_OBJECT_ID_SOURCE } from "@blast/core/lib/sui/ids.ts";
import { coreCoin, indexedPoolCoin, isStandalonePool, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";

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

// Keep the initial three-field format valid during rollout. It can supply caps only.
const primary = registration.pick({ coinType: true, poolKey: true, decimals: true });
// Bound parsing separately from the active batch. Published entries retire without
// consuming a slot. Each pending market adds a metadata read and a burn balance read.
const marketPairs = z.array(z.union([registration, primary])).max(64);
const MAX_PENDING_MARKETS = 8;

/** Full metadata also permits an exact market read, never discovery or ranking. */
export function previewMarkets(raw: string | undefined, exact?: ReturnType<typeof exactPoolRegistration>) {
  if (!raw?.trim()) return [];
  try {
    const pairs = marketPairs.parse(JSON.parse(raw));
    // A catalog coin without a tracked market is still pending. The catalog's decimals stand.
    const pending = pairs.filter((pair) => !indexedPoolCoin(pair.coinType));
    const registrations = exact ? [...pairs, exact] : pairs;
    const keys = registrations.flatMap(pair => "additionalTapePool" in pair && pair.additionalTapePool
      ? [pair.poolKey, pair.additionalTapePool] : [pair.poolKey]);
    const unique = new Set(registrations.map(pair => pair.coinType)).size === registrations.length
      && new Set(keys).size === keys.length;
    if (unique && pending.length <= MAX_PENDING_MARKETS && pending.every(pair => !isStandalonePool(pair.poolKey) &&
      (coreCoin(pair.coinType)?.decimals ?? pair.decimals) === pair.decimals &&
      (!("additionalTapePool" in pair) || !pair.additionalTapePool || !isStandalonePool(pair.additionalTapePool)))) {
      return pending.map((pair) => ({ ...pair, quote: SUI_POOL_QUOTE, preview: true as const }));
    }
  } catch {
    // Do not echo server configuration.
  }
  throw new Error("Invalid BLAST_PREVIEW_MARKETS_JSON");
}
