import { z } from "zod";

import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";

import { OPEN_GATES, restAfterFailure, type VenueGates } from "../venue-limits.ts";

/** Parchment's public reads. They need no key. Whole numbers come as `"123n"`. */
const BASE = "https://api.parchment.trade/api/parchment";
/** What failed isn't asked again for this long. */
const REST_MS = 2_000;
const MAX_BYTES = 2 * 1_024 * 1_024;

const whole = z.string().regex(/^-?\d+n$/).transform((text) => BigInt(text.slice(0, -1)));
const count = whole.transform(Number);

const marketSchema = z.object({
  marketId: z.string(), symbol: z.string(), status: count, enabled: z.boolean(), delisted: z.boolean(), opensPaused: z.boolean(), closesPaused: z.boolean(),
  oracleKilled: z.boolean(), paramsStale: z.boolean(), sessionState: z.string().nullable(), sessionEndsAtMs: count.nullable(),
  execFee: whole, openTakerFeeBps: whole, winFeeBps: whole, longOi: whole, shortOi: whole, maxLongOi: whole, maxShortOi: whole,
  longLockedExposure: whole, shortLockedExposure: whole, maxLongExposure: whole, maxShortExposure: whole,
  impact: z.object({ closeFeePpm: whole, deadbandPpm: whole, sizeCostFreeSkew: whole, sizeCostSkewScale: whole, sizeCostMaxPpm: whole, winCurveCPpm: whole }),
  risk: z.object({ bustBufferWad: whole, minLeverage: whole, maxLeverage: whole, minMargin: whole, minNotional: whole, maxPositionNotional: whole, maxTxNotional: whole, maxAccountNotional: whole }),
  timing: z.object({ minHoldMs: count }),
  price: z.object({ priceWad: whole.nullable(), timestampMs: count.nullable(), maxAgeMs: count, status: z.string() }),
});
/** A new market has gaps until Parchment has read it. It is left out, and the others stay. */
const marketsSchema = z.object({ markets: z.array(z.unknown()) }).transform(({ markets }) => markets.flatMap((market) => marketSchema.safeParse(market).data ?? []));
const statsSchema = z.object({
  markets: z.array(z.object({ marketId: z.string(), volume24h: whole, price24hAgoWad: whole.nullable(), openInterestLong: whole, openInterestShort: whole })),
});
const sideSchema = z.object({ marketId: z.string(), isLong: z.boolean(), committed: whole, positions: count });
const payoutLimitsSchema = z.object({
  enabled: z.boolean(), poolCash: whole, sideBudget: whole, sides: z.array(sideSchema),
  params: z.object({ leverages: z.array(whole).min(1), multiplesBps: z.array(whole).min(1), poolShareBps: whole }),
});
const candlesSchema = z.object({ candles: z.array(z.object({ timeMs: count, openWad: whole, highWad: whole, lowWad: whole, closeWad: whole })) });

export type ApiMarket = z.infer<typeof marketSchema>;
export type ApiPayoutLimits = z.infer<typeof payoutLimitsSchema> & Readonly<{ readAtMs: number }>;
export type Resolution = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

export function createParchmentApi({ fetch = globalThis.fetch, now = Date.now, gates = OPEN_GATES }: Readonly<{ fetch?: typeof globalThis.fetch; now?: () => number; gates?: VenueGates }> = {}) {
  const bounded = boundedFetch(5_000, fetch);
  async function ask<Value>(path: string, schema: z.ZodType<Value>): Promise<Value> {
    const response = await bounded(`${BASE}${path}`, { headers: { accept: "application/json" }, redirect: "error" });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Parchment answered ${response.status}.`);
    }
    const text = await readBoundedText(response, MAX_BYTES);
    if (text === null) throw new Error("Parchment's answer is too large.");
    return schema.parse(z.object({ data: z.unknown() }).parse(JSON.parse(text)).data);
  }
  const get = <Value>(path: string, schema: z.ZodType<Value>) => gates.now(() => ask(path, schema));
  const rest = restAfterFailure(REST_MS, now);
  /** One read of each kind at a time for everybody on this process. */
  function shared<Value>(name: string, ttlMs: number) {
    const cache = createReadCache<Value>(ttlMs, 1, now);
    return (load: () => Promise<Value>) => cache.read(name, rest(name, load));
  }
  const [markets, stats, payoutLimits] = [
    shared<readonly ApiMarket[]>("markets", 1_000), shared<z.infer<typeof statsSchema>["markets"]>("stats", 30_000), shared<ApiPayoutLimits>("limits", 3_000),
  ];
  return Object.freeze({
    markets: () => markets(() => get("/markets", marketsSchema)),
    stats: () => stats(async () => (await get("/markets/stats", statsSchema)).markets),
    payoutLimits: () => payoutLimits(async () => {
      const readAtMs = now();
      return { ...await get("/payout-cap", payoutLimitsSchema), readAtMs };
    }),
    /** Oldest first, and never more than asked. Whoever asks keeps them, because only a read's own time says how old they are. */
    candles: async (marketId: string, resolution: Resolution, limit: number) =>
      (await gates.history(() => ask(`/markets/${marketId}/candles?resolution=${resolution}&limit=${limit}`, candlesSchema))).candles.sort((a, b) => a.timeMs - b.timeMs).slice(-limit),
  });
}
export type ParchmentApi = ReturnType<typeof createParchmentApi>;
