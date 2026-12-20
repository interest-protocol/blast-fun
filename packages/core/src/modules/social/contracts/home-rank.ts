import { z } from "zod";
import { MARKET_STREAM_BUDGET } from "../../launchpad-contract/market-stream.ts";
import { financialDecimalSchema, type FinancialReadonly } from "./financial-wire.ts";
import { homeCoinSchema, homeDexSidesSchema, homeRecentVolumeSchema } from "./home-schemas.ts";
import { HOME_PAGE_DEFAULT } from "./home.ts";

const count = z.number().int().nonnegative();
const row = z.object({
  key: z.string().min(1),
  promoted_until_ms: homeCoinSchema.shape.promoted_until_ms,
  coin_type: homeCoinSchema.shape.coin_type,
  symbol: homeCoinSchema.shape.symbol,
  name: homeCoinSchema.shape.name,
  icon_url: homeCoinSchema.shape.icon_url,
  lifecycle: homeCoinSchema.shape.lifecycle,
  venue: homeCoinSchema.shape.venue,
  score: count,
  volume_source: z.enum(["dex_volume", "activity"]),
  volume_usd: financialDecimalSchema.nullable(),
  volume_complete: z.boolean(),
  volume_below_cent: z.boolean(),
  volume_5m: homeRecentVolumeSchema.optional(),
  activity_events: count,
  participants: count,
  /** The DEX coverage `trades` rests on; `trades` itself counts curve trades plus Cetus and Bluefin swaps. */
  trade_scope: z.literal("cetus_bluefin").nullable(),
  trades: count.nullable(),
  trade_sides: homeDexSidesSchema.optional(),
  traders: z.literal(0).nullable(),
}).refine(value =>
  (value.trade_scope === null) === (value.trades === null) &&
  value.traders === (value.trades === 0 ? 0 : null) &&
  (!value.trade_sides || value.trade_sides.buys + value.trade_sides.sells === value.trades) &&
  (!value.volume_complete || value.volume_usd !== null),
);

export const homeRankWindowSchema = z.enum(["1h", "24h"]);
export type HomeRankWindow = z.infer<typeof homeRankWindowSchema>;
export const homeRankKind = (window: HomeRankWindow) => `home_trending_${window}` as const;

export const homeRankSnapshotSchema = z.object({
  kind: z.enum([homeRankKind("1h"), homeRankKind("24h")]),
  revision: z.number().int().positive(),
  clock_ms: count,
  dex_clock_ms: count.nullable(),
  market_checkpoint: count,
  presale_checkpoint: count,
  total: count,
  rows: z.array(row).max(HOME_PAGE_DEFAULT),
}).refine(value =>
  value.rows.length === Math.min(value.total, HOME_PAGE_DEFAULT) &&
  new Set(value.rows.map(item => item.key)).size === value.rows.length,
);
export type HomeRankSnapshot = FinancialReadonly<z.infer<typeof homeRankSnapshotSchema>>;

/**
 * v2: Trending's volume order. The key and the frame kind both changed at the cutover, so a reader never takes a
 * v1 (relevance-ordered) snapshot or seed, and a tab keeps no v1 revision watermark against the v2 sequence.
 */
export const homeRankSnapshotKey = (namespace: string, window: HomeRankWindow = "1h") => `${namespace}:home-rank:discover-${window}:v2`;
export const HOME_RANK_MAX_FRAME_BYTES = MARKET_STREAM_BUDGET.maxChunkBytes;
const encoder = new TextEncoder();
export const homeRankEvent = (json: string) => `event: home_rank\ndata: ${json}\n\n`;

/** The cache stores JSON, but the socket's limit applies to the entire UTF-8 SSE block. */
export function encodeHomeRankSnapshot(snapshot: HomeRankSnapshot): string {
  const wire = JSON.stringify(homeRankSnapshotSchema.parse(snapshot));
  if (encoder.encode(homeRankEvent(wire)).byteLength > HOME_RANK_MAX_FRAME_BYTES) {
    throw new RangeError("Home rank snapshot exceeds 16 KiB");
  }
  return wire;
}
