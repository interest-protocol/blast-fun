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
