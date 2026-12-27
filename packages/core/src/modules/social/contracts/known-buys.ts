import { z } from "zod";

import { feedItemDefinitions } from "./items.ts";
import { socialAtomsSchema, socialCoinTypeSchema, socialCountSchema } from "./primitives.ts";

/**
 * Buys of a coin by people the reader knows (docs/social/iphone-app-server.md): the accounts they follow, and the
 * traders in profit on the public leaderboard.
 */
export const KNOWN_BUYS_PATH = "/api/social/me/home/known-buys";
/** Coins one read may name, `coin` once for each. */
export const KNOWN_BUYS_COINS_MAX = 10;
/** The newest buys kept for each coin and group. */
export const KNOWN_BUYS_PER_COIN = 20;
export const KNOWN_BUYS_SPAN_MS = 30 * 24 * 60 * 60 * 1_000;

const centsSchema = z.string().regex(/^(0|[1-9][0-9]*)\.[0-9]{2}$/);

export const knownBuySchema = z.object({
  entry_id: z.string(),
  at_ms: socialCountSchema,
  actor: feedItemDefinitions.accountActor,
  /** `followed` also for a followed person who is a known trader. */
  relation: z.enum(["followed", "trader"]),
  coin_atoms: socialAtomsSchema.nullable(),
  /** What the buy cost; null without a price. */
  usd: centsSchema.nullable(),
  /** The coin's market cap right after the buy; null when it was not recorded (older trades). */
  market_cap_usd: centsSchema.nullable(),
});
export type KnownBuy = Readonly<z.infer<typeof knownBuySchema>>;

export const knownBuysSchema = z.object({
  from_ms: socialCountSchema,
  /** False while the leaderboard's traders are not loaded: only followed people's buys are listed then. */
  traders_ready: z.boolean(),
  /** In the order asked. A coin that neither Blast nor another launchpad we read has is left out. */
  coins: z.array(z.object({
    coin_type: socialCoinTypeSchema,
    /** Now; null when unknown. */
    market_cap_usd: centsSchema.nullable(),
    /** Newest first. */
    buys: z.array(knownBuySchema).max(KNOWN_BUYS_PER_COIN),
  })).max(KNOWN_BUYS_COINS_MAX),
});
export type KnownBuys = Readonly<z.infer<typeof knownBuysSchema>>;
