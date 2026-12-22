import { z } from "zod";
import { compareExact, exactDecimal } from "../../lib/exact-amount.ts";
import { COIN_TYPE_WITH_GENERICS, SUI_OBJECT_ID_PATTERN } from "../../lib/sui/ids.ts";
import { EVENT_CURSOR } from "./cursor.ts";
import { signedAtomicSchema } from "./decimal.ts";
import { POOL_KEY } from "./venues.ts";

/**
 * One browser stream covers a coin page's curve and venue pool, or the app Home's shown rows
 * (the web's `APP_HOME_LIVE_ROWS`: at most 24 pools, so each shown row's `coin_stats` reaches it).
 * `maxTopics` is the relay's limit until its reader's hello names a higher one (`max_topics`): an older
 * reader takes 200 topics per connection, `feed` and `activity` included.
 */
export const MARKET_STREAM_BUDGET = Object.freeze({
  maxPoolsPerClient: 24,
  maxPriceCoinsPerClient: 20,
  maxPriceCoins: 128,
  maxTopics: 192,
  maxUpstreamFrameChars: 131_072,
  maxChunkBytes: 16_384,
  queueBytesPerClient: 65_536,
  heartbeatMs: 4_000,
  heartbeatTimeoutMs: 9_000,
});
export const MARKET_STREAM_PATH = "/api/launchpad/market/stream";

export const displayPriceCoinSchema = z.string().max(320).regex(/^[\w:<>,]+$/).regex(COIN_TYPE_WITH_GENERICS);
const eventCursor = z.string().regex(EVENT_CURSOR);
const timestampMs = z.number().int().positive();
const atomic = z.string().max(128).regex(/^(0|[1-9][0-9]*)$/);
const side = z.enum(["buy", "sell"]);
const usd = z.string().max(128).regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/);
const quoteType = z.string().max(1024).regex(/^[\w:<>,]+$/).refine((value) => (
  COIN_TYPE_WITH_GENERICS.test(value) || /^(address|bool|signer|u(8|16|32|64|128|256)|vector<.+>)$/.test(value)
));
const poolKey = z.string().regex(POOL_KEY);
const tradeCue = z.object({
  coin_type: displayPriceCoinSchema,
  cursor: eventCursor,
  side,
  timestamp_ms: timestampMs,
  quote_atoms: atomic.refine((value) => value !== "0"),
});
export const marketTradeCueSchema = z.union([
  tradeCue.extend({
    source: z.literal("coin_swap"),
    pool_key: poolKey,
    quote_type: quoteType,
    usd: usd.nullable(),
  }),
  tradeCue.extend({
    source: z.undefined().optional(),
    pool_key: poolKey.optional().catch(undefined),
    quote_type: displayPriceCoinSchema.optional().catch(undefined),
    usd: z.string().max(128).refine((value) => {
      const amount = exactDecimal(value);
      return amount !== null && compareExact(amount, { n: 1n, scale: 0 }) > 0;
    }),
  }),
]);
export type MarketTradeCue = Readonly<z.infer<typeof marketTradeCueSchema>>;

/** A verified physical fill. The reader's envelope cursor belongs to transport only. */
export const marketCoinSwapSchema = z.object({
  coin_type: displayPriceCoinSchema,
  cursor: eventCursor.refine((cursor) => cursor.endsWith(":0")),
  timestamp_ms: timestampMs,
  venue: z.enum(["cetus", "bluefin"]),
  pool_id: z.string().regex(SUI_OBJECT_ID_PATTERN),
  digest: z.string().min(32).max(44).regex(/^[1-9A-HJ-NP-Za-km-z]+$/),
  sender: z.string().regex(SUI_OBJECT_ID_PATTERN),
  side,
  base_amount: atomic,
  quote_type: quoteType,
  quote_amount: atomic,
  usd_value: usd.nullable(),
});
export type MarketCoinSwap = Readonly<z.infer<typeof marketCoinSwapSchema>>;

export const marketCoinSwapCoverageSchema = z.object({
  from_checkpoint: z.number().int().nonnegative(),
  through_checkpoint: z.number().int().nonnegative(),
}).refine((coverage) => coverage.from_checkpoint <= coverage.through_checkpoint);

export const marketCoinSwapSnapshotSchema = z.object({
  applied_checkpoint: z.number().int().nonnegative(),
  coverage: marketCoinSwapCoverageSchema.nullable(),
  swaps: z.array(marketCoinSwapSchema).max(50),
});

/** Same recent window as the present coin trade list. One reset may span several socket messages. */
export const COIN_SWAP_TAPE_LIMIT = 20;
export const marketCoinTapeFrameSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("snapshot"),
    coin: displayPriceCoinSchema,
    checkpoint: z.number().int().nonnegative(),
    from_checkpoint: z.number().int().nonnegative(),
    /** The last whole checkpoint. Live rows above it can be in the snapshot's tail. */
    complete_checkpoint: z.number().int().nonnegative().optional(),
    part: z.number().int().min(0).max(COIN_SWAP_TAPE_LIMIT - 1),
    last: z.boolean(),
    swaps: z.array(marketCoinSwapSchema).max(COIN_SWAP_TAPE_LIMIT),
  }),
  z.object({ kind: z.literal("swap"), swap: marketCoinSwapSchema }),
  z.object({ kind: z.literal("unavailable"), coin: displayPriceCoinSchema }),
]);
export type MarketCoinTapeFrame = Readonly<z.infer<typeof marketCoinTapeFrameSchema>>;

export const displayPriceSchema = z.object({
  coin_type: displayPriceCoinSchema,
  usd_price: z.string().max(128).regex(/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/),
  as_of_ms: z.number().int().positive(),
  /** The time of the oldest price this one was converted through; equals `as_of_ms` for a coin priced directly. */
  quote_as_of_ms: z.number().int().positive().optional(),
  /** The coin whose price is that oldest link; the coin itself when it is priced directly. */
  quote_coin_type: displayPriceCoinSchema.optional(),
  /** Inclusive checkpoint-time deadline across all pricing links. Older readers omit it. */
  fresh_until_ms: timestampMs.optional(),
});
export type DisplayPrice = Readonly<z.infer<typeof displayPriceSchema>>;
export const displayPriceFrameSchema = z.object({
  checkpoint: z.number().int().nonnegative(),
  /** When the prices' checkpoint was committed on chain. An older relay omits it. */
  checkpoint_ms: timestampMs.optional(),
  prices: z.array(displayPriceSchema).max(MARKET_STREAM_BUDGET.maxPriceCoinsPerClient),
  /** A complete read no longer prices these subscribed coins. Never inferred from a failed read. */
  removed: z.array(displayPriceCoinSchema).max(MARKET_STREAM_BUDGET.maxPriceCoinsPerClient).optional(),
});
export type DisplayPriceFrame = Readonly<z.infer<typeof displayPriceFrameSchema>>;
/**
 * A heartbeat's `prices`: the newest price read's checkpoint and its time, sent while prices are quiet too.
 * `sent_ms` is the relay's own clock, so a wrong browser clock cannot make our data look late.
 */
export const displayPriceClockSchema = z.object({
  checkpoint: z.number().int().nonnegative(),
  checkpoint_ms: timestampMs,
  sent_ms: timestampMs,
});
export type DisplayPriceClock = Readonly<z.infer<typeof displayPriceClockSchema>>;
const decimal = z.string().max(80).regex(/^-?\d+(\.\d+)?$/).nullable();
const count = z.number().int().nonnegative().nullable();
/** A share in basis points of the live supply: the reader sends a decimal string ("1873"), floored, 0..10000. */
const bpsShare = z.string().max(5).regex(/^\d+$/).refine((value) => Number(value) <= 10_000).transform(Number);
/**
 * One window of a coin's flow, as the reader sends it (blast-infra docs/api.md `coin_stats`): the tape sums,
 * the launch curve's `net_quote_flow`, `buyers` and `sellers` (null without a curve), and `buy_quote` and
 * `sell_quote` in quote atoms. Quote is not USD: in USD an amount is amount × `quote_usd.price` ×
 * 10^(`quote_usd.expo` − `quote_decimals`).
 */
const coinStatsFlowSchema = z.object({
  volume_quote: decimal, volume_usd: decimal, buys: count, sells: count, trades: count,
  net_quote_flow: decimal, buyers: count, sellers: count, buy_quote: decimal, sell_quote: decimal,
  change_bps: signedAtomicSchema.max(80).nullable(),
}).partial().nullable();
const coinStatsHealthSchema = z.object({
  holders: count, top10_bps: bpsShare.nullable(), dev_bps: bpsShare.nullable(), dev_sold: z.boolean().nullable(), sniper_bps: bpsShare.nullable(),
  /** blast-infra#379: the 25 largest holders' share, the same addresses left out as top10. It came later, so it drops alone when it does not parse, never the block's older fields. */
  top25_bps: bpsShare.nullable().optional().catch(undefined),
  reserves: z.array(z.object({ label: z.enum(["curve", "pool", "vault"]), bps: bpsShare })).max(8).nullable(),
}).partial().nullable();
/**
 * `coin_stats` (protocol.md section 4): a coin's numbers after a checkpoint. State, not log:
 * the latest wins, it is never replayed, and the relay sends it outside the cursor order.
 */
export const coinStatsFrameSchema = z.object({
  type: z.literal("coin_stats"),
  coin: displayPriceCoinSchema,
  pool_key: z.string().regex(POOL_KEY),
  checkpoint: z.number().int().nonnegative(),
  timestamp_ms: z.number().int().nonnegative(),
  cursor: z.string().regex(EVENT_CURSOR),
  provenance: z.unknown(),
  lifecycle: z.string().max(32).nullable(),
  price: decimal,
  market_cap: decimal,
  market: z.object({ market_cap_usd: decimal, fdv_usd: decimal, change_24h_bps: signedAtomicSchema.max(80).nullable() }).partial().nullable(),
  quote_usd: z.record(z.string().max(64), z.unknown()).nullable(),
  window_24h: z.object({ volume_quote: decimal, volume_usd: decimal, buys: count, sells: count, trades: count }).partial().nullable(),
  /** The 24h volume every page shows: curve tape trades plus Cetus and Bluefin swaps, `usd_complete` false on a partial sum. */
  volume_24h: z.object({ usd: decimal, usd_complete: z.boolean() }).partial().nullable(),
  holders: count,
  progress_bps: z.number().int().min(0).max(10_000).nullable(),
  liquidity_quote: decimal,
  /** Per-window flow (blast-infra 1a): optional, and a block that does not parse drops alone, never the frame. */
  windows: z.object({ "5m": coinStatsFlowSchema, "1h": coinStatsFlowSchema, "6h": coinStatsFlowSchema, "24h": coinStatsFlowSchema }).partial().nullable().optional().catch(undefined),
  /** Holder health (blast-infra 1a): optional, and a block that does not parse drops alone, never the frame. */
  health: coinStatsHealthSchema.optional().catch(undefined),
}).partial({ lifecycle: true, price: true, market_cap: true, market: true, quote_usd: true, window_24h: true, volume_24h: true, holders: true, progress_bps: true, liquidity_quote: true });
export type CoinStatsFrame = Readonly<z.infer<typeof coinStatsFrameSchema>>;
export const displayPriceSnapshotSchema = z.object({
  prices: z.array(z.unknown()).max(MARKET_STREAM_BUDGET.maxPriceCoins),
  provenance: z.unknown(),
});

export function marketStreamEnabled(
  environment: Readonly<Record<string, string | undefined>>,
): boolean {
  const value = environment.BLAST_BACKEND_MARKET_STREAM_ENABLED;
  if (value !== undefined && value !== "false" && value !== "true")
    throw new Error(
      "BLAST_BACKEND_MARKET_STREAM_ENABLED must be true or false.",
    );
  return value === "true";
}

const distinctTopics = (topics: string[]) => new Set(topics).size === topics.length;

/** Topic bounds apply to both the opening query and every live set frame. */
export const marketStreamTopics = {
  pools: z.array(poolKey).max(MARKET_STREAM_BUDGET.maxPoolsPerClient).refine(distinctTopics),
  price_coins: z.array(displayPriceCoinSchema).max(MARKET_STREAM_BUDGET.maxPriceCoinsPerClient).refine(distinctTopics),
  presale: z.string().regex(SUI_OBJECT_ID_PATTERN).nullable(),
};
const topics = z.object(marketStreamTopics);
const streamKeys = new Set(["pool", "cursor", "activity", "price_coin", "presale", "discovery", "home_rank"]);

export function marketStreamSubscription(request: Request) {
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some(key => !streamKeys.has(key))) throw new Error("Invalid market stream query.");
  function single(key: string) {
    const values = params.getAll(key);
    if (values.length > 1) throw new Error("Invalid market stream query.");
    return values[0] ?? null;
  }
  function flag(key: string) {
    const value = single(key);
    if (value !== null && value !== "true") throw new Error("Invalid market stream flag.");
    return value === "true";
  }
  const { pools, price_coins: priceCoins, presale } = topics.parse({
    pools: params.getAll("pool"), price_coins: params.getAll("price_coin"), presale: single("presale"),
  });
  const activity = flag("activity");
  const discovery = flag("discovery");
  const homeRank = flag("home_rank");
  const cursors = [single("cursor"), request.headers.get("last-event-id")];
  if ((!pools.length && !presale && !activity && !discovery && !homeRank) ||
      cursors.some(cursor => cursor !== null && !EVENT_CURSOR.test(cursor))) {
    throw new Error("Invalid market stream query.");
  }
  return { pools, priceCoins, presale, activity, discovery, homeRank };
}
