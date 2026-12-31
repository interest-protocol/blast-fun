import { isDeepStrictEqual } from "node:util";
import { hintOf } from "@blast/core/modules/live/hint-frames-relay.ts";
import { presaleMarketFrameSchema } from "@blast/core/modules/live/presale-market-frames.ts";
import { ACTIVITY_HINT_STREAM_BUDGET } from "@blast/core/modules/backend-api/stream-budget.ts";
import { publicErrorResponse } from "@blast/core/lib/http-errors.ts";
import { EVENT_CURSOR, compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import {
  COIN_SWAP_TAPE_LIMIT,
  MARKET_STREAM_BUDGET as B,
  marketTradeCueSchema,
  marketCoinSwapSchema,
  marketCoinSwapCoverageSchema,
  marketCoinSwapSnapshotSchema,
  type MarketTradeCue,
  type MarketCoinSwap,
  type MarketCoinTapeFrame,
  marketStreamSubscription,
} from "@blast/core/modules/launchpad-contract/market-stream.ts";
import {
  deploymentMismatch,
  parseInfraProvenance,
  type ExpectedDeployment,
} from "@blast/core/modules/launchpad-contract/provenance.ts";
import {
  parseAtomic,
  parsePriceString,
  parseUsdString,
} from "@blast/core/modules/launchpad-contract/decimal.ts";
import type { WebSocket } from "undici";
import { poolDevHealth, type PoolDevHealth } from "@blast/core/modules/launchpad-contract/pool-dev-health.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { parseOpeningRound } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { DiscoveryResponse } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import {
  DisplayPriceFeed,
  type DisplayPriceReader,
  type DisplayPriceSubscription,
} from "./display-price-feed.ts";
import { projectDiscovery } from "../launchpad-discovery/live.ts";
import type { HomeRankFeed } from "./home-rank-feed.ts";
import { HomeLanes, type HomeLaneFeed } from "./home-lanes.ts";
import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HintSink } from "../../lib/hint-subscription.ts";

/** Only the upstream operations this read-only relay needs. */
export interface RelaySocket {
  send(text: string): void;
  close(): void;
  onmessage:
    | ((event: Parameters<NonNullable<WebSocket["onmessage"]>>[0]) => void)
    | null;
  onclose:
    | ((event: Parameters<NonNullable<WebSocket["onclose"]>>[0]) => void)
    | null;
  onerror:
    | ((event: Parameters<NonNullable<WebSocket["onerror"]>>[0]) => void)
    | null;
}

type Frame = Readonly<Record<string, unknown>>;
/** What one socket streams: a `set` replaces it whole. */
export type MarketSet = Readonly<{
  pools: readonly string[];
  priceCoins: readonly string[];
  presale: string | null;
  discovery?: boolean;
  homeRank?: boolean;
  /** The app Home lanes this socket follows (`home:<lane>`); hello says `home_lanes` when served. */
  homeLanes?: readonly AppHomeColumn[];
  tradeCues?: boolean;
  swapCoin?: string;
}>;
/**
 * A socket's handle: `set` changes its pools, coins and presale in place; kept pools keep their fence. With `only`,
 * no cue or tape topic outside it starts, whatever today's coin list adds for the same coins.
 */
export type MarketSubscription = Readonly<{
  stop(): void;
  set(next: MarketSet, only?: ReadonlySet<string>): void;
}>;
/** `set` mutates the pools, coins and presale; `activity` stays as the socket opened. */
type Client = {
  pools: readonly string[];
  priceCoins: readonly string[];
  activity: boolean;
  cuePools: readonly string[];
  cueCoins: readonly string[];
  swapCoin?: string;
  presale: string | null;
  prices?: DisplayPriceSubscription;
  homeRank?: HomeRankFeed;
  wantsHomeRank: boolean;
  sendHomeRank: (frame: Uint8Array) => void;
  lanes: readonly AppHomeColumn[];
  sendLane: (frame: Uint8Array) => void;
  resume: Map<string, string>;
  /** Ring bytes this socket's resumes may still replay; past it, a pool gets a fresh fence instead. */
  replayLeft: number;
  sink: HintSink;
  stop: () => void;
};
type CoinTape = {
  checkpoint: number;
  completeCheckpoint: number;
  fromCheckpoint: number;
  swaps: readonly MarketCoinSwap[];
  encoded?: readonly Uint8Array[];
};
type CoinSwapTopic = {
  clients: Set<Client>;
  request?: { id: number; sentAt: number };
  retryAt?: number;
  transport?: string;
  tape?: CoinTape;
  latest?: string;
};
type Topic = {
  clients: Set<Client>;
  cueClients: Set<Client>;
  fence?: Frame;
  cursor?: string;
  priceMissing?: boolean;
  /** The opening round as last seen: a browser counts its bidders from the fence until the next bid. */
  round?: Frame;
  deadline?: ReturnType<typeof setTimeout>;
  /** Recent frames for browser resume; every frame after `floor` is here. */
  ring: { cursor: string; bytes: Uint8Array; at: number }[];
  ringBytes: number;
  /** Recent committed fills from the reader's shared pool snapshot and later frames. */
  trades?: readonly Frame[];
  /**
   * The newest stage frame (`lifecycle` or `opening_round`) this process saw: delivered, or replayed
   * while upstream was away. A tape from an older cursor would skip it. Kept across fences: a cursor
   * older than it missed it whichever fence came since.
   */
  untaped?: string;
  floor?: string;
  /**
   * An upstream resume from `resumeFrom` is in flight. The reader answers
   * `[replayed log frames…, resume_complete, snapshot]`; replayed frames carry
   * no summary or open candle, which only the trailing snapshot holds.
   */
  resuming?: boolean;
  /** Where that resume starts: the pool had every frame up to this position when its upstream was lost. */
  resumeFrom?: string;
  /** A replayed frame arrived: the trailing snapshot is a new fence. Otherwise it is dropped. */
  resumeChanged?: boolean;
  /** A wait before the pool's next upstream subscribe, after a failed one; its frames are dropped meanwhile. */
  retry?: ReturnType<typeof setTimeout>;
  /** Re-fences since the last fence: picks the next wait from `RETRY_MS`. */
  attempt?: number;
  /** When the current fence was set: a fence that held `STABLE_MS` restarts the backoff. */
  fencedAt?: number;
  /** Its browsers were told `recovering`; the next fence ends it. */
  recovering?: boolean;
  /** The reader does not know the pool: its browsers were told `unavailable`. */
  missing?: boolean;
  /**
   * The latest `coin_stats` (state, not log): sent after each fence, never in the ring. Encoded for tabs, and as
   * received for lanes that take the topic later. `lost`: its subscription ended. The reader never replays one, so
   * a newer one may have been missed, and the next snapshot decides whether it still holds (`settleStats`).
   */
  stats?: { bytes: Uint8Array; frame: Frame; unsent?: boolean; lost?: boolean };
  /** The newest `coin_stats` checkpoint seen, kept when `stats` is dropped: an older one never follows it. */
  statsCheckpoint?: number;
  /** Held for the app Home lanes: their coins' numbers come from it, with or without a client. */
  lane?: boolean;
};
/** Options for a direct socket subscriber. */
export type MarketSubscribeOptions = Readonly<{
  resume?: ReadonlyMap<string, string>;
  homeRank?: HomeRankFeed;
}>;
/**
 * How long, and how many frames, each pool keeps for browser resume. `replayBytes` bounds one pool's
 * replay; `openReplayBytes` bounds all of one socket's, a quarter of its send queue, so a tab that
 * resumes 24 busy pools is fenced, not closed as slow.
 */
export const RESUME_RING = Object.freeze({
  ms: 120_000,
  frames: 256,
  bytes: 65_536,
  replayBytes: 32_768,
  openReplayBytes: B.queueBytesPerClient / 4,
});
/** Every trade is recent enough for a browser resume. */
const withinResumeRing = (trades: readonly Frame[]) =>
  trades.every((trade) => safeCount(trade.timestamp_ms) && Number(trade.timestamp_ms) >= Date.now() - RESUME_RING.ms);
/** Upstream losses that keep browsers connected while the relay reconnects. */
const UPSTREAM_LOSS = new Set(["upstream-unavailable", "upstream-silent", "upstream-resync", "upstream-invalid", "handshake-timeout"]);
/** How long a pool subscribe waits for its fence before the pool re-fences. */
const FENCE_MS = 10_000;
/** Waits before a re-fencing pool subscribes again: at once, then 5 s, 10 s and every 30 s. */
const RETRY_MS = [0, 5_000, 10_000, 30_000] as const;
/** A fence or an upstream that held this long counts as recovered: its next fault starts the backoff over. */
const STABLE_MS = 60_000;
/** A pool the reader does not know is asked again this often. */
const MISSING_RETRY_MS = 60_000;
/** With no market progress for this long, browsers are told the stream is `late`: two pongs in a row without any. */
const LATE_MS = 5_000;
/** And `stale` after this long. */
const STALE_MS = 30_000;
/** Topics of the reader's connection left for `feed` and `activity`, with room to spare. */
const SPARE_TOPICS = 8;
/** While the upstream reconnects, browsers keep getting heartbeats this long, then fall back on their own. */
const LOSS_HEARTBEAT_MS = 30_000;

/** `topics` split into operations the reader takes: each at most 4 KiB, about 45 pools. */
function* operations(topics: readonly string[], operation: (topics: readonly string[]) => Frame) {
  const written = (batch: readonly string[]) => JSON.stringify(operation(batch));
  let batch: string[] = [];
  for (const topic of topics) {
    if (batch.length && encoder.encode(written([...batch, topic])).byteLength > 4_096) {
      yield { topics: batch, text: written(batch) };
      batch = [];
    }
    batch.push(topic);
  }
  if (batch.length) yield { topics: batch, text: written(batch) };
}

/** Ends every browser: a bad hello or another deployment's frame. Any other upstream fault is per pool or an upstream loss. */
class Fatal extends Error {}
const encoder = new TextEncoder();
/** Frames that change a coin's stage. A tape skips them; a missed `candle_closed` is repaired by the chart's read at every fence. */
const STAGE_FRAMES: ReadonlySet<unknown> = new Set(["lifecycle", "opening_round"]);
/** Raises the topic's newest stage cursor to `cursor` when `type` is a stage frame. */
function markUntaped(topic: Topic, cursor: string, type: unknown): void {
  if (STAGE_FRAMES.has(type) && (!topic.untaped || compareEventCursors(cursor, topic.untaped) > 0)) topic.untaped = cursor;
}
/**
 * Keeps the `coin_stats` of a lost subscription only while nothing says that a newer one was missed: the snapshot
 * lists no later trade (without a list, only an unchanged resume says so) and no other holder count.
 */
function settleStats(topic: Topic, snapshot: Frame, unchanged: boolean): void {
  const stats = topic.stats;
  if (!stats?.lost) return;
  const trade = Array.isArray(snapshot.trades) ? (snapshot.trades[0] as Frame | undefined) : undefined;
  const quiet = trade ? Number(trade.checkpoint) <= Number(stats.frame.checkpoint) : unchanged;
  const holders = (snapshot.summary as Frame | null | undefined)?.holders ?? stats.frame.holders;
  if (quiet && holders === stats.frame.holders) stats.lost = false;
  else topic.stats = undefined;
}
/** Where `cursor` sits in the topic's tape; -1 when absent or a stage frame came after it, since a tape carries trades only. */
function tapePosition(topic: Topic, cursor: string | undefined): number {
  if (!cursor || (topic.untaped !== undefined && compareEventCursors(topic.untaped, cursor) > 0)) return -1;
  return (topic.trades ?? []).findIndex((trade) => trade.cursor === cursor);
}
const event = (name: string, value: unknown, id?: string) =>
  encoder.encode(
    `${id ? `id: ${id}\n` : ""}event: ${name}\ndata: ${JSON.stringify(value)}\n\n`,
  );
const HEARTBEAT = event("heartbeat", {});
export const COIN_SWAPS_PREFIX = "coin_swaps:";
const coinTape = (frame: MarketCoinTapeFrame) => event("coin_tape", frame);

function validTapeRow(swap: MarketCoinSwap, coin: string, from: number, through: number, prior?: MarketCoinSwap): boolean {
  const checkpoint = Number(swap.cursor.split(":", 1)[0]);
  return swap.coin_type === coin && checkpoint >= from && checkpoint <= through && (
    prior === undefined || compareEventCursors(prior.cursor, swap.cursor) > 0
  );
}

function tapeSnapshot(coin: string, tape: CoinTape): readonly Uint8Array[] {
  if (tape.encoded) return tape.encoded;
  // Six schema-bounded rows fit even at the maximum quote type, cursor and amount sizes.
  const rowsPerPart = 6;
  const encode = (swaps: readonly MarketCoinSwap[], part: number, last: boolean) =>
    coinTape({
      kind: "snapshot", coin, checkpoint: tape.checkpoint, from_checkpoint: tape.fromCheckpoint,
      ...(tape.completeCheckpoint < tape.checkpoint ? { complete_checkpoint: tape.completeCheckpoint } : {}),
      swaps: [...swaps], part, last,
    });
  const frames = [];
  for (let start = 0; start < tape.swaps.length; start += rowsPerPart) {
    const end = start + rowsPerPart;
    frames.push(encode(tape.swaps.slice(start, end), frames.length, end >= tape.swaps.length));
  }
  tape.encoded = frames.length ? frames : [encode([], 0, true)];
  return tape.encoded;
}
const object = (value: unknown): Frame => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid market frame.");
  return value as Frame;
};
const safeCount = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
function withoutLabels(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutLabels);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "labels" && key !== "label_reasons")
        .map(([key, item]) => [key, withoutLabels(item)]),
    );
  return value;
}

/** The relay's send time joins the engine's hop stamps (protocol.md section 4); frames without `hops`, or with all 8 keys used, pass unchanged. */
export function stampRelay(frame: unknown, now: number): unknown {
  const provenance = (frame as { provenance?: { hops?: unknown } }).provenance;
  const hops = provenance?.hops;
  if (!hops || typeof hops !== "object" || Array.isArray(hops) || Object.keys(hops).length >= 8) return frame;
  return { ...(frame as object), provenance: { ...provenance, hops: { ...hops, relay_ms: now } } };
}

function marketPool(frame: Frame): string {
  let pool: unknown;
  if (frame.type === "snapshot") {
    if (typeof frame.topic !== "string" || !frame.topic.startsWith("pool:"))
      throw new Error();
    pool = frame.topic.slice(5);
  } else
    pool =
      frame.type === "trade" ? object(frame.trade).pool_key : frame.pool_key;
  if (typeof pool !== "string" || !POOL_KEY.test(pool))
    throw new Error();
  return pool;
}

function validateEnvelope(frame: Frame, expected: ExpectedDeployment): string {
  const provenance = parseInfraProvenance(frame.provenance);
  if (
    !safeCount(frame.checkpoint) ||
    !safeCount(frame.timestamp_ms) ||
    provenance.checkpoint !== frame.checkpoint ||
    provenance.timestampMs !== frame.timestamp_ms ||
    typeof frame.cursor !== "string" ||
    !EVENT_CURSOR.test(frame.cursor)
  )
    throw new Error();
  if (deploymentMismatch(provenance, expected)) throw new Fatal();
  const checkpoint = BigInt(frame.cursor.split(":")[0]!);
  if (
    frame.type === "snapshot"
      ? checkpoint > BigInt(frame.checkpoint as number)
      : checkpoint !== BigInt(frame.checkpoint as number)
  )
    throw new Error();
  return frame.cursor;
}

function validateTrade(frame: Frame): void {
  const trade = object(frame.trade);
  if (
    typeof trade.cursor !== "string" ||
    !EVENT_CURSOR.test(trade.cursor) ||
    trade.checkpoint !== frame.checkpoint ||
    trade.timestamp_ms !== frame.timestamp_ms ||
    !["buy", "sell"].includes(String(trade.side))
  )
    throw new Error();
  if (
    trade.cursor.split(":").slice(0, 3).join(":") !==
      String(frame.cursor).split(":").slice(0, 3).join(":") ||
    compareEventCursors(trade.cursor, String(frame.cursor)) > 0 ||
    !["pre_share_buy", "buy", "sell", "opening_round", "swap"].includes(
      String(trade.kind),
    )
  )
    throw new Error();
  if (trade.price !== null) parsePriceString(trade.price, "trade.price");
  parseAtomic(trade.quote_amount, "trade.quote_amount", 128);
  parseAtomic(trade.meme_amount, "trade.meme_amount", 128);
  if (trade.volume_usd !== null)
    parseUsdString(trade.volume_usd, "trade.volume_usd");
}

function validateCandle(frame: Frame): void {
  const candle = object(frame.candle);
  if (
    !safeCount(candle.bucket_start) ||
    frame.interval !== candle.interval ||
    !["1s", "1m", "5m", "15m", "1h", "4h", "1d", "1w"].includes(
      String(frame.interval),
    )
  )
    throw new Error();
  for (const field of ["open", "high", "low", "close"])
    parsePriceString(candle[field], `candle.${field}`);
  for (const field of ["volume_quote", "volume_meme"])
    parseAtomic(candle[field], `candle.${field}`, 128);
  for (const field of ["buys", "sells", "trades"])
    if (!safeCount(candle[field])) throw new Error();
  if (candle.volume_usd !== null)
    parseUsdString(candle.volume_usd, "candle.volume_usd");
}

/** Whether the frame's latest trade lacks a price; undefined when the frame says nothing about it. */
function priceMissing(frame: Frame): boolean | undefined {
  if (frame.type === "snapshot" && Array.isArray(frame.trades)) {
    const latest = frame.trades.map(object).find((trade) => trade.kind !== "opening_round_fill");
    return latest !== undefined && latest.price == null;
  }
  if (frame.type === "trade") return object(frame.trade).price === null;
  return undefined;
}

function snapshotDevHealth(pool: string, frame: Frame): PoolDevHealth | undefined {
  if (frame.type !== "snapshot" || !frame.dev_health) return undefined;
  const health = poolDevHealth(frame.dev_health, frame.checkpoint as number);
  const summary = frame.summary as Frame | null;
  return health && summary?.pool_key === pool && summary.coin === health.coin ? health : undefined;
}

type FencePoint = Readonly<{ checkpoint: unknown; cursor: string; provenance: unknown; devHealth?: PoolDevHealth }>;

/** The `status: live` block a pool's browsers get: every later frame follows this cursor. */
function fenceStatus(pool: string, at: FencePoint, { priceMissing, round }: Pick<Topic, "priceMissing" | "round">): Frame {
  return {
    state: "live",
    pool_key: pool,
    checkpoint: at.checkpoint,
    cursor: at.cursor,
    provenance: at.provenance,
    ...(at.devHealth && { dev_health: at.devHealth }),
    ...(priceMissing ? { price_missing: true } : {}),
    ...(round && { opening_round: round }),
  };
}

/** The pool's opening round in a snapshot or its own frame; `known` in a frame that says nothing of it. */
function openingRound(frame: Frame, known?: Frame): Frame | undefined {
  if (frame.type === "snapshot") return ((frame.summary as Frame | null | undefined)?.opening_round ?? undefined) as Frame | undefined;
  return frame.type === "opening_round" ? object(frame.opening_round) : known;
}

function validateMarketBody(frame: Frame): void {
  if (frame.type === "trade") validateTrade(frame);
  if (frame.type === "candle_closed") validateCandle(frame);
  if (frame.type === "opening_round") parseOpeningRound(frame.opening_round, "opening_round");
}

export function trackedCuePools(coins: readonly string[], enabled?: boolean): readonly string[] {
  return enabled ? [...new Set(coins.flatMap((coin) => indexedPoolCoin(coin)?.poolKeys ?? []))] : [];
}

function trackedCueCoins(coins: readonly string[], enabled?: boolean): readonly string[] {
  return enabled ? coins.filter((coin) => indexedPoolCoin(coin) !== undefined) : [];
}

export function trackedSwapCoins(coins: readonly string[], activity?: Pick<MarketSet, "tradeCues" | "swapCoin">): readonly string[] {
  const cues = trackedCueCoins(coins, activity?.tradeCues);
  return activity?.swapCoin && !cues.includes(activity.swapCoin) ? [...cues, activity.swapCoin] : cues;
}

export class MarketStreamRelay {
  readonly #connect: () => RelaySocket;
  readonly #expected: ExpectedDeployment;
  readonly #prices?: DisplayPriceFeed;
  /** Live sockets; the process's configured stream count. */
  readonly #maxClients: number;
  readonly #topics = new Map<string, Topic>();
  readonly #coinSwaps = new Map<string, CoinSwapTopic>();
  #coinSwapsSupported = false;
  #coinSwapCoverageSupported = false;
  #coinSwapRequest = 0;
  readonly #presales = new Map<string, Set<Client>>();
  readonly #clients = new Set<Client>();
  #socket: RelaySocket | null = null;
  #ready = false;
  #hello: Frame | null = null;
  #hintReady = false;
  #discovering = false;
  readonly #discoveryClients = new Set<Client>();
  #discoveryPages = new Map<string, { bytes: Uint8Array; display: string }>();
  #discoveryRevision = -1n;
  #presaleCheckpoint: number | null = null;
  #feedPending = false;
  #pongDeadline?: ReturnType<typeof setTimeout>;
  #handshake?: ReturnType<typeof setTimeout>;
  #heartbeat?: ReturnType<typeof setInterval>;
  #ending = false;
  #reopen?: ReturnType<typeof setTimeout>;
  #reopenAttempt = 0;
  /** The upstream resumes in flight, each with its pools, in the order the reader answers them. */
  #resumes: (readonly string[])[] = [];
  /** The newest market position the reader delivered. More frames at the same position may still follow. */
  #latest?: string;
  /**
   * The position before `#latest`. The reader sends every pool's frames in one order, so each fenced pool it
   * streams without a break has all of its frames up to here.
   */
  #through?: string;
  /**
   * Snapshots this upstream still owes, by pool. A pool left and joined again before its first answer is owed
   * two: until the second, frames sent between the two subscriptions are missing.
   */
  #owed = new Map<string, number>();
  /** The pool and coin topics this process may hold: what the reader's hello allows one connection. */
  #maxTopics: number = B.maxTopics;
  /** A pong on this socket carried `market_checkpoint`; a reader that sends none never makes the stream late. */
  #watched = false;
  #progressAt = 0;
  /** The newest checkpoint any market frame or pong brought, on any socket: a new reader behind it is late too. */
  #progressed = -1;
  /** When browsers last got a heartbeat, and whether the upstream sent anything since. */
  #beatAt = 0;
  #heard = false;
  /** What browsers were last told of a market that stopped moving. */
  #behind?: "late" | "stale";
  /** When the upstream was lost; cleared once a new one is ready. */
  #lostAt?: number;
  /** When this upstream said hello: one that held `STABLE_MS` restarts the reconnect backoff. */
  #readyAt = 0;
  /** The hello subscribe (activity and pools) is unanswered: a topic-less error before the first pong is its refusal. */
  #helloPending = false;
  /** The app Home lanes, when this process serves them; one copy shared by every tab. */
  readonly #lanes?: HomeLanes;
  /** The pools the lanes want, best first, and those held for them now (within the topic budget). */
  #laneWanted: readonly string[] = [];
  readonly #lanePools = new Set<string>();
  #syncingLanes = false;
  /** Lane demand changed while a lane pass ran: the pass runs again. */
  #lanesDirty = false;
  /** The lanes' membership stopped updating (`HomeLaneFeed`): lane tabs are told `stale`, scoped by `home_lanes`. */
  #lanesStale = false;

  constructor(
    connect: () => RelaySocket,
    expected: ExpectedDeployment,
    prices?: DisplayPriceReader,
    maxClients: number = ACTIVITY_HINT_STREAM_BUDGET.maxClients,
    lanes?: HomeLaneFeed,
  ) {
    this.#connect = connect;
    this.#maxClients = maxClients;
    this.#expected = expected;
    if (prices) this.#prices = new DisplayPriceFeed(prices);
    if (lanes) {
      const home = new HomeLanes((pools) => {
        this.#laneWanted = pools;
        this.#syncLanePools();
      });
      this.#lanes = home;
      lanes.subscribe((snapshot) => home.apply(snapshot), (stale) => {
        this.#lanesStale = stale;
        const bytes = this.#lanesStatus();
        for (const client of this.#clients) if (client.lanes.length) this.#send(client, bytes);
      });
    }
  }

  /** Whether a new socket for these pools and coins fits the shared tables now; it never fills them silently. */
  admits(pools: readonly string[], priceCoins: readonly string[]): boolean {
    return this.#clients.size < this.#maxClients && this.fits(pools, priceCoins);
  }

  /** Whether an open socket may add these pools and coins: the pool and coin tables only, as it is already a client. */
  fits(pools: readonly string[], priceCoins: readonly string[], activity?: Pick<MarketSet, "tradeCues" | "swapCoin">): boolean {
    const requested = new Set([...pools, ...trackedCuePools(priceCoins, activity?.tradeCues)]);
    const added = [...requested].filter((pool) => !this.#topics.has(pool)).length;
    const addedCoins = trackedSwapCoins(priceCoins, activity).filter((coin) => !this.#coinSwaps.has(coin)).length;
    // Topics held only for the lanes give way to a client's (`#reclaimLaneTopics`).
    const spare = this.#laneOnlyTopics(requested).length;
    return this.#topics.size + this.#coinSwaps.size + added + addedCoins - spare <= this.#maxTopics && (this.#prices?.admits(priceCoins) ?? true);
  }

  subscribe(request: Request, sink: HintSink, options: MarketSubscribeOptions = {}): Response | MarketSubscription {
    let parsed: ReturnType<typeof marketStreamSubscription>;
    try {
      parsed = marketStreamSubscription(request);
      if (parsed.homeRank && !options.homeRank) throw new Error("Home rank is unavailable.");
    } catch {
      return publicErrorResponse(
        "invalid_parameter",
        "Invalid subscription to market pools or coin prices.",
        400,
      );
    }
    const { pools, priceCoins, presale, discovery, homeRank } = parsed;
    const added = pools.filter((pool) => !this.#topics.has(pool));
    if (
      this.#clients.size >= this.#maxClients ||
      this.#topics.size + this.#coinSwaps.size + added.length - this.#laneOnlyTopics(new Set(pools)).length > this.#maxTopics
    )
      return publicErrorResponse(
        "service_unavailable",
        "Market streaming is busy. Please retry.",
        503,
        { headers: { "Retry-After": "5" } },
      );
    const client: Client = {
      pools: [],
      homeRank: options.homeRank,
      wantsHomeRank: homeRank === true,
      sendHomeRank: frame => this.#send(client, frame),
      lanes: [],
      sendLane: frame => this.#send(client, frame),
      priceCoins: [],
      activity: parsed.activity || presale !== null,
      cuePools: [],
      cueCoins: [],
      presale: null,
      resume: new Map(options.resume),
      replayLeft: RESUME_RING.openReplayBytes,
      sink,
      stop: () => {
        if (!this.#clients.delete(client)) return;
        // The lanes take freed topics once, after every pool, cue and swap hold is gone.
        this.#holdingLanes(() => {
          client.prices?.stop();
          client.homeRank?.unsubscribe(client.sendHomeRank);
          this.#setLanes(client, []);
          this.#setDiscovery(client, false);
          this.#leavePresale(client);
          this.#releaseTopics(client, client.pools);
          this.#setCues(client, []);
          this.#setCoinSwaps(client, [], undefined);
        });
        sink.close();
        if (!this.#clients.size) this.#disconnect();
      },
    };
    this.#clients.add(client);
    this.#setPrices(client, priceCoins);
    this.#joinPresale(client, presale);
    this.#send(client, event("status", { state: "connecting" }));
    this.#holdingLanes(() => {
      this.#reclaimLaneTopics(added.length, new Set(pools));
      this.#joinTopics(client, pools);
    });
    this.#greetHints(client);
    if (this.#behind) this.#send(client, event("status", { state: this.#behind }));
    this.#setDiscovery(client, discovery === true);
    const subscription = { stop: client.stop, set: (next: MarketSet, only?: ReadonlySet<string>) => this.#set(client, next, only) };
    // A refused send already dropped the client: start nothing for it.
    if (!this.#clients.has(client)) return subscription;
    if (!this.#heartbeat) this.#heartbeat = setInterval(() => this.#beat(), B.heartbeatMs);
    if (!this.#socket && !this.#reopen) this.#open();
    else this.#subscribeFresh(added);
    return subscription;
  }

  /**
   * Replaces what one socket streams. Removed pools leave (upstream `unsubscribe` when last);
   * added ones join and catch up, and a pool new to the process is subscribed upstream now, or on
   * the next hello while the upstream is away. Kept pools are untouched. The caller checked `fits`.
   */
  #set(client: Client, next: MarketSet, only?: ReadonlySet<string>): void {
    if (!this.#clients.has(client)) return;
    // `fits` counted this socket's own pools: topics it frees go to lane pools only after its own joins.
    this.#holdingLanes(() => this.#setNow(client, next, only));
  }

  /** Runs `work` with lane pools held still, then gives them what is left once (unless an outer pass will). */
  #holdingLanes(work: () => void): void {
    const syncing = this.#syncingLanes;
    this.#syncingLanes = true;
    try {
      work();
    } finally {
      this.#syncingLanes = syncing;
      if (!syncing) this.#syncLanePools();
    }
  }

  /** Topics held only for the lanes (no tab or cue holds them), but none of `except`. */
  #laneOnlyTopics(except: ReadonlySet<string>): string[] {
    const spare: string[] = [];
    for (const pool of this.#lanePools) {
      const topic = this.#topics.get(pool);
      if (topic && !topic.clients.size && !topic.cueClients.size && !except.has(pool)) spare.push(pool);
    }
    return spare;
  }

  /**
   * A tab's pools come before the lanes': frees lane-only topics, worst ranked first, until `need`
   * new topics fit. The caller holds lane pools still, so a freed one is not taken straight back.
   */
  #reclaimLaneTopics(need: number, keep: ReadonlySet<string>): void {
    const rank = new Map(this.#laneWanted.map((pool, index) => [pool, index]));
    const spare = this.#laneOnlyTopics(keep).toSorted((a, b) => (rank.get(b) ?? Infinity) - (rank.get(a) ?? Infinity));
    for (const pool of spare) {
      if (this.#topics.size + this.#coinSwaps.size + need <= this.#maxTopics) return;
      const topic = this.#topics.get(pool)!;
      this.#lanePools.delete(pool);
      topic.lane = false;
      this.#releaseEmptyTopic(pool, topic);
    }
  }

  #setNow(client: Client, next: MarketSet, only?: ReadonlySet<string>): void {
    const removed = client.pools.filter((pool) => !next.pools.includes(pool));
    const added = next.pools.filter((pool) => !client.pools.includes(pool));
    this.#releaseTopics(client, removed);
    // A failed upstream `unsubscribe` ends the session; a refused `recovering` stops this client.
    if (!this.#clients.has(client)) return;
    this.#setPrices(client, next.priceCoins);
    this.#setDiscovery(client, next.discovery === true);
    client.wantsHomeRank = next.homeRank === true;
    this.#syncHomeRank(client);
    this.#setLanes(client, next.homeLanes ?? []);
    if (!this.#clients.has(client)) return;
    if (next.presale !== client.presale) {
      this.#leavePresale(client);
      this.#joinPresale(client, next.presale);
      if (next.presale && client.activity && this.#hintReady) this.#send(client, event("hint", this.#hintPong(true)));
    }
    const allowed = (topic: string) => !only || only.has(topic);
    const cuePools = trackedCuePools(next.priceCoins, next.tradeCues).filter(allowed);
    const hasTape = (coin: string) => allowed(COIN_SWAPS_PREFIX + coin);
    const fresh = [...new Set([...added, ...cuePools])].filter((pool) => !this.#topics.has(pool));
    const freshCoins = trackedSwapCoins(next.priceCoins, next).filter((coin) => hasTape(coin) && !this.#coinSwaps.has(coin));
    this.#reclaimLaneTopics(fresh.length + freshCoins.length, new Set([...added, ...cuePools]));
    this.#joinTopics(client, added);
    if (this.#clients.has(client)) this.#setCues(client, cuePools);
    if (this.#clients.has(client)) {
      this.#setCoinSwaps(client, trackedCueCoins(next.priceCoins, next.tradeCues).filter(hasTape), next.swapCoin);
    }
    this.#subscribeFresh(fresh);
  }

  #setDiscovery(client: Client, enabled: boolean): void {
    if (enabled && this.#clients.has(client)) {
      if (this.#discoveryClients.has(client)) return;
      this.#discoveryClients.add(client);
      for (const page of this.#discoveryPages.values()) this.#send(client, page.bytes);
    } else {
      this.#discoveryClients.delete(client);
    }
    this.#syncDiscovery();
  }

  /** A socket's lanes: a lane it joins sends it whole at once (the shared encoded snapshot). */
  #setLanes(client: Client, lanes: readonly AppHomeColumn[]): void {
    const home = this.#lanes;
    if (!home) return;
    const wanted = this.#clients.has(client) ? lanes : [];
    for (const lane of client.lanes) if (!wanted.includes(lane)) home.leave(lane, client.sendLane);
    const added = wanted.filter((lane) => !client.lanes.includes(lane));
    // A tab that starts on the lanes hears whether their membership is current (a tab may have heard `stale` before).
    if (!client.lanes.length && wanted.length) this.#send(client, this.#lanesStatus());
    client.lanes = wanted;
    for (const lane of added) {
      if (!this.#clients.has(client)) break;
      home.join(lane, client.sendLane);
    }
    this.#syncLanePools();
    this.#syncDiscovery();
  }

  /**
   * Holds the lanes' pools while any tab follows a lane, best first, within the shared topic budget;
   * releases them when none does. A pool a tab also holds stays for it.
   */
  #syncLanePools(): void {
    if (this.#syncingLanes) {
      this.#lanesDirty = true;
      return;
    }
    this.#syncingLanes = true;
    try {
      // A release inside a pass can stop the last lane tab; the pass then runs again on the new demand.
      for (let pass = 0; pass < 3; pass += 1) {
        this.#lanesDirty = false;
        this.#syncLanePoolsNow();
        if (!this.#lanesDirty) break;
      }
    } finally {
      this.#lanesDirty = false;
      this.#syncingLanes = false;
    }
  }

  /** The lanes' `status`: `stale` while their membership stopped updating, scoped by `home_lanes`. */
  #lanesStatus(): Uint8Array {
    return event("status", { state: this.#lanesStale ? "stale" : "fresh", home_lanes: true });
  }

  #syncLanePoolsNow(): void {
    const wanted = this.#lanes?.listening ? this.#laneWanted : [];
    const keep = new Set(wanted);
    for (const pool of [...this.#lanePools]) {
      if (keep.has(pool)) continue;
      this.#lanePools.delete(pool);
      const topic = this.#topics.get(pool);
      if (!topic) continue;
      topic.lane = false;
      this.#releaseEmptyTopic(pool, topic);
    }
    const fresh: string[] = [];
    const rank = new Map(wanted.map((pool, index) => [pool, index]));
    for (const [index, pool] of wanted.entries()) {
      if (this.#lanePools.has(pool)) continue;
      const known = this.#topics.has(pool);
      // A full table skips only a pool that needs a new topic: one a tab already holds is still the lanes'.
      // It first frees the worst-ranked topic held only for the lanes, if that one ranks below this pool.
      if (!known && this.#topics.size + this.#coinSwaps.size >= this.#maxTopics && !this.#freeLaneTopicBelow(index, rank)) continue;
      const topic = this.#topic(pool);
      topic.lane = true;
      this.#lanePools.add(pool);
      if (!known) fresh.push(pool);
      // A topic a tab already holds sends no new snapshot: give the lanes the numbers it has.
      else if (topic.stats) this.#lanes?.stats(topic.stats.frame);
    }
    this.#subscribeFresh(fresh);
  }

  /** Frees the worst-ranked lane-only topic ranked below `index`; false when there is none. */
  #freeLaneTopicBelow(index: number, rank: ReadonlyMap<string, number>): boolean {
    let worst: string | undefined;
    for (const pool of this.#laneOnlyTopics(new Set())) {
      if ((rank.get(pool) ?? -1) > index && (!worst || rank.get(pool)! > rank.get(worst)!)) worst = pool;
    }
    if (!worst) return false;
    const topic = this.#topics.get(worst)!;
    this.#lanePools.delete(worst);
    topic.lane = false;
    this.#releaseEmptyTopic(worst, topic);
    return true;
  }

  #syncDiscovery(): void {
    const enabled = this.#discoveryClients.size > 0 || this.#lanes?.listening === true;
    if (!this.#hintReady || this.#hello?.discovery !== true || enabled === this.#discovering) return;
    this.#discovering = enabled;
    if (!enabled) this.#clearDiscovery();
    try {
      this.#socket?.send(JSON.stringify({ op: "discover", enabled }));
    } catch {
      this.#end("upstream-unavailable");
    }
  }

  #clearDiscovery(): void {
    this.#discoveryPages.clear();
    this.#discoveryRevision = -1n;
  }

  #discovery(frame: Frame): void {
    if (!this.#discovering || typeof frame.revision !== "string" || !/^(0|[1-9]\d{0,19})$/.test(frame.revision)) return;
    const revision = BigInt(frame.revision);
    if (revision <= this.#discoveryRevision) return;
    const provenance = parseInfraProvenance(frame.provenance);
    if (deploymentMismatch(provenance, this.#expected)) throw new Fatal();
    const unavailable = (view: DiscoveryResponse["view"]): DiscoveryResponse => ({
      view, section: { state: "unavailable", reason: "frame-too-large", provenance },
    });
    const pack = (page: DiscoveryResponse) => event("discovery", { revision: frame.revision, provenance: frame.provenance, page });
    const pages = frame.new === null && frame.progress === null
      ? [unavailable("new"), unavailable("near_graduation")]
      : projectDiscovery(frame, provenance);
    this.#discoveryRevision = revision;
    const fresh = pages.find((page) => page.view === "new");
    if (fresh?.section.state === "available") this.#lanes?.launches(fresh.section.data.rows, Date.now());
    for (let page of pages) {
      let bytes = pack(page);
      if (bytes.byteLength > B.maxChunkBytes) {
        page = unavailable(page.view);
        bytes = pack(page);
      }
      const display = JSON.stringify(page.section.state === "available" ? page.section.data : page.section.state);
      const previous = this.#discoveryPages.get(page.view);
      this.#discoveryPages.set(page.view, { bytes, display });
      if (previous?.display === display) continue;
      for (const client of this.#discoveryClients) this.#send(client, bytes);
    }
  }

  /** Upstream `subscribe` for pools new to the process that still have a topic: a client dropped while joining left none. */
  #subscribeFresh(pools: readonly string[]): void {
    const live = pools.filter((pool) => this.#topics.has(pool));
    if (this.#ready && live.length) this.#subscribe("subscribe", live);
  }

  /** Changes the coin list in place: a restart would resend kept coins and could abort the shared read. */
  #setPrices(client: Client, coins: readonly string[]): void {
    client.priceCoins = coins;
    if (!this.#prices) return;
    if (!coins.length) {
      client.prices?.stop();
      client.prices = undefined;
    } else if (client.prices) client.prices.update(coins);
    else client.prices = this.#prices.subscribe(coins,
      (frame) => this.#send(client, event("prices", frame)),
      (ready) => this.#send(client, event("price_status", { ready })),
    );
  }

  #joinPresale(client: Client, presale: string | null): void {
    client.presale = presale;
    if (!presale) return;
    const clients = this.#presales.get(presale) ?? new Set<Client>();
    clients.add(client);
    this.#presales.set(presale, clients);
  }

  #leavePresale(client: Client): void {
    const presale = client.presale;
    client.presale = null;
    if (!presale) return;
    const clients = this.#presales.get(presale);
    clients?.delete(client);
    if (!clients?.size) this.#presales.delete(presale);
  }

  #syncHomeRank(client: Client): void {
    if (this.#hello && client.wantsHomeRank && this.#clients.has(client)) client.homeRank?.subscribe(client.sendHomeRank);
    else client.homeRank?.unsubscribe(client.sendHomeRank);
  }

  #greetHints(client: Client): void {
    if ((!client.activity && !client.wantsHomeRank) || !this.#hello) return;
    this.#send(client, event("hint", client.homeRank ? { ...this.#hello, home_rank: true } : this.#hello));
    if (this.#hintReady && client.activity) this.#send(client, event("hint", this.#hintPong(client.presale !== null)));
    this.#syncHomeRank(client);
  }

  /** Each catch-up can drop the client (its sink refused); then it joins nothing more. */
  #joinTopics(client: Client, pools: readonly string[]): void {
    for (const pool of pools) {
      if (!this.#clients.has(client)) return;
      client.pools = [...client.pools, pool];
      const topic = this.#topic(pool);
      topic.clients.add(client);
      this.#catchUp(client, pool, topic);
    }
  }

  #topic(pool: string): Topic {
    const current = this.#topics.get(pool);
    if (current) {
      return current;
    }
    const topic: Topic = { clients: new Set(), cueClients: new Set(), ring: [], ringBytes: 0 };
    this.#topics.set(pool, topic);
    return topic;
  }

  #setCues(client: Client, pools: readonly string[]): void {
    const previous = client.cuePools;
    client.cuePools = pools;
    for (const pool of pools) {
      if (!previous.includes(pool)) {
        this.#topic(pool).cueClients.add(client);
      }
    }
    for (const pool of previous) {
      if (pools.includes(pool)) {
        continue;
      }
      const topic = this.#topics.get(pool);
      if (topic) {
        topic.cueClients.delete(client);
        this.#releaseEmptyTopic(pool, topic);
      }
    }
  }

  #setCoinSwaps(client: Client, cues: readonly string[], swapCoin: string | undefined): void {
    const oldDetail = client.swapCoin;
    const previous = client.cueCoins;
    const releasedCoins = oldDetail && !previous.includes(oldDetail) ? [...previous, oldDetail] : previous;
    const coins = swapCoin && !cues.includes(swapCoin) ? [...cues, swapCoin] : cues;
    client.cueCoins = cues;
    client.swapCoin = swapCoin;
    this.#releaseCoinSwaps(client, releasedCoins.filter((coin) => !coins.includes(coin)));
    if (!this.#clients.has(client)) return;
    for (const coin of coins) {
      if (releasedCoins.includes(coin)) continue;
      const topic = this.#coinSwaps.get(coin) ?? { clients: new Set<Client>() };
      topic.clients.add(client);
      this.#coinSwaps.set(coin, topic);
    }
    if (swapCoin && oldDetail !== swapCoin) {
      const tape = this.#coinSwaps.get(swapCoin)?.tape;
      if (tape) this.#sendTapeSnapshot(client, swapCoin, tape);
    }
    this.#syncCoinSwaps();
  }

  #releaseCoinSwaps(client: Client, coins: readonly string[]): void {
    const topics: string[] = [];
    for (const coin of coins) {
      const topic = this.#coinSwaps.get(coin);
      if (!topic) continue;
      topic.clients.delete(client);
      if (topic.clients.size) continue;
      this.#coinSwaps.delete(coin);
      if (topic.request) topics.push(COIN_SWAPS_PREFIX + coin);
    }
    this.#sendTopics("unsubscribe", topics);
  }

  #sendTapeSnapshot(client: Client, coin: string, tape: CoinTape): void {
    for (const frame of tapeSnapshot(coin, tape)) this.#send(client, frame);
  }

  #syncCoinSwaps(): void {
    if (!this.#hintReady || !this.#coinSwapsSupported) return;
    const now = Date.now();
    const wanted: string[] = [];
    const id = this.#coinSwapRequest + 1;
    for (const [coin, topic] of this.#coinSwaps) {
      if (topic.request && !topic.transport && now - topic.request.sentAt >= FENCE_MS) {
        this.#retryCoinSwap(coin, now);
        if (!this.#hintReady) return;
      }
      if (topic.request || (topic.retryAt ?? 0) > now) continue;
      topic.request = { id, sentAt: now };
      wanted.push(COIN_SWAPS_PREFIX + coin);
    }
    if (!wanted.length) return;
    this.#coinSwapRequest = id;
    this.#sendTopics("subscribe", wanted, id);
  }

  #retryCoinSwap(coin: string, retryAt: number): void {
    const topic = this.#coinSwaps.get(coin);
    if (!topic?.request) return;
    topic.request = undefined;
    topic.transport = undefined;
    topic.retryAt = retryAt;
    this.#clearCoinTape(coin, topic);
    this.#sendTopics("unsubscribe", [COIN_SWAPS_PREFIX + coin]);
  }

  #coinSwapSnapshot(frame: Frame, coin: string): void {
    const topic = this.#coinSwaps.get(coin);
    if (!topic?.request || frame.request_id !== topic.request.id) return;
    try {
      const transport = validateEnvelope(frame, this.#expected);
      const snapshot = marketCoinSwapSnapshotSchema.parse(frame);
      if (snapshot.applied_checkpoint !== frame.checkpoint) throw new Error();
      topic.transport = transport;
      this.#installCoinTape(coin, topic, snapshot);
    } catch (error) {
      if (error instanceof Fatal) throw error;
      this.#retryCoinSwap(coin, Date.now() + MISSING_RETRY_MS);
    }
  }

  #installCoinTape(coin: string, topic: CoinSwapTopic, snapshot: ReturnType<typeof marketCoinSwapSnapshotSchema.parse>): void {
    const from = snapshot.coverage?.from_checkpoint;
    const checkpoint = snapshot.applied_checkpoint;
    if (!this.#coinSwapCoverageSupported || from === undefined || snapshot.coverage?.through_checkpoint !== checkpoint) {
      this.#clearCoinTape(coin, topic);
      return;
    }
    const swaps = snapshot.swaps.slice(0, COIN_SWAP_TAPE_LIMIT);
    if (swaps.some((swap, index) => !validTapeRow(swap, coin, from, checkpoint, swaps[index - 1]))) throw new Error();
    const tape = { checkpoint, completeCheckpoint: checkpoint, fromCheckpoint: from, swaps };
    topic.tape = tape;
    for (const client of topic.clients) {
      if (client.swapCoin === coin) this.#sendTapeSnapshot(client, coin, tape);
    }
  }

  #clearCoinTape(coin: string, topic: CoinSwapTopic): void {
    if (!topic.tape) return;
    topic.tape = undefined;
    const bytes = coinTape({ kind: "unavailable", coin });
    for (const client of topic.clients) {
      if (client.swapCoin === coin) this.#send(client, bytes);
    }
  }

  #appendCoinTape(topic: CoinSwapTopic, swap: MarketCoinSwap, checkpoint: number): void {
    const tape = topic.tape;
    if (!tape) return;
    if (tape.swaps[0] && compareEventCursors(swap.cursor, tape.swaps[0].cursor) <= 0) return;
    topic.tape = {
      checkpoint: Math.max(tape.checkpoint, checkpoint),
      completeCheckpoint: tape.completeCheckpoint,
      fromCheckpoint: tape.fromCheckpoint,
      swaps: [swap, ...tape.swaps.slice(0, COIN_SWAP_TAPE_LIMIT - 1)],
    };
    let bytes: Uint8Array | undefined;
    for (const client of topic.clients) {
      if (client.swapCoin === swap.coin_type) this.#send(client, bytes ??= coinTape({ kind: "swap", swap }));
    }
  }

  #coinSwap(frame: Frame): void {
    const parsed = marketCoinSwapSchema.safeParse(frame.swap);
    if (!parsed.success) return;
    const swap = parsed.data;
    const topic = this.#coinSwaps.get(swap.coin_type);
    if (!topic?.transport || frame.replayed === true) return;
    try {
      const transport = validateEnvelope(frame, this.#expected);
      if (compareEventCursors(transport, topic.transport) <= 0) return;
      const slot = (cursor: string) => cursor.slice(0, cursor.lastIndexOf(":"));
      if (swap.timestamp_ms !== frame.timestamp_ms || slot(swap.cursor) !== slot(transport)) throw new Error();
      topic.transport = transport;
      this.#appendCoinTape(topic, swap, Number(frame.checkpoint));
      const cue = marketTradeCueSchema.safeParse({
        source: "coin_swap",
        coin_type: swap.coin_type,
        cursor: swap.cursor,
        side: swap.side,
        timestamp_ms: swap.timestamp_ms,
        pool_key: `${swap.venue}:${swap.pool_id}`,
        quote_type: swap.quote_type,
        quote_atoms: swap.quote_amount,
        usd: swap.usd_value,
      });
      if (cue.success && this.#claimCue(topic, cue.data)) {
        const bytes = event("trade_cue", cue.data);
        for (const client of topic.clients) {
          if (client.cueCoins.includes(swap.coin_type)) this.#send(client, bytes);
        }
      }
    } catch (error) {
      if (error instanceof Fatal) throw error;
      this.#retryCoinSwap(swap.coin_type, Date.now() + MISSING_RETRY_MS);
    }
  }

  #claimCue(topic: CoinSwapTopic, cue: MarketTradeCue): boolean {
    // Pool and coin frames for the same fill share the physical transaction and event slots.
    const cursor = cue.cursor.replace(/:[^:]+$/, ":0");
    if (topic.latest && compareEventCursors(cursor, topic.latest) <= 0) return false;
    topic.latest = cursor;
    return true;
  }

  /** A joining browser gets the pool's fence and what it missed, or `recovering` while the pool has none. */
  #catchUp(client: Client, pool: string, topic: Topic): void {
    if (!topic.fence) {
      if (topic.recovering) this.#send(client, event("status", { state: "recovering", pool_key: pool }));
      return;
    }
    const cursor = client.resume.get(pool);
    client.resume.delete(pool);
    const missed = this.#missed(topic, topic.resuming ? undefined : cursor);
    if (missed && missed.bytes <= client.replayLeft) {
      client.replayLeft -= missed.bytes;
      // The ring holds every frame after the browser's cursor: keep its state, send only what it missed.
      const replayThrough = missed.frames.at(-1)?.cursor ?? missed.from;
      this.#send(client, event("status", { ...topic.fence, cursor: missed.from, resumed: true, replay_through: replayThrough }));
      for (const frame of missed.frames) this.#send(client, frame.bytes);
    } else if (topic.resuming && cursor) client.resume.set(pool, cursor);
    else this.#sendTapeFence(client, pool, topic, cursor, true);
    if (topic.stats) this.#send(client, topic.stats.bytes);
  }

  /**
   * Another gateway can recover when the committed snapshot contains the last applied trade.
   * Membership, not age or a checkpoint guess, proves coverage. Use the normal history fence
   * after expiry, an incomplete snapshot, or a replay that exceeds the output budget. A browser's
   * own resume cursor also spends its open's replay budget (`fromOpen`). A tape carries trades
   * only: after a stage frame newer than the cursor (`untaped`), the browser
   * gets the plain fence and reloads its history instead. A stage it missed arrives with a later
   * `coin_stats`, not with this fence.
   */
  #sendTapeFence(client: Client, pool: string, topic: Topic, cursor: string | undefined, fromOpen = false): void {
    if (!topic.fence) return;
    const trades = topic.trades ?? [];
    const position = tapePosition(topic, cursor);
    if (position >= 0) {
      const missed = trades.slice(0, position);
      const bytes = event("tape", { pool_key: pool, provenance: topic.fence.provenance, trades: missed });
      // An up-to-date cursor sends nothing, so it resumes even with the open's replay budget spent.
      const spend = fromOpen && missed.length > 0;
      const budget = spend ? Math.min(B.maxChunkBytes, client.replayLeft) : B.maxChunkBytes;
      if (bytes.byteLength <= budget && withinResumeRing(missed)) {
        if (spend) client.replayLeft -= bytes.byteLength;
        if (missed.length) this.#send(client, bytes);
        this.#send(client, event("status", { ...topic.fence, tape_resumed: true }));
        return;
      }
    }
    this.#send(client, event("status", topic.fence));
  }

  /** Latest wins by checkpoint; its cursor may precede trades it already counts, so it skips the cursor order. */
  #stats(topic: Topic, frame: Frame): void {
    if (typeof frame.coin !== "string" || frame.coin.length > 320) throw new Error();
    // The reader answers a subscribe with a snapshot first: before it, only an ended subscription's are on their way.
    if (!topic.fence || (!topic.resuming && this.#owed.has(marketPool(frame)))) return;
    const checkpoint = frame.checkpoint as number;
    if (checkpoint < (topic.statsCheckpoint ?? checkpoint)) return;
    if (topic.lane) this.#lanes?.stats(frame);
    const bytes = event("stats", stampRelay(withoutLabels(frame), Date.now()));
    if (bytes.byteLength > B.maxChunkBytes) return;
    const send = !topic.resuming;
    // Held during a resume: the trailing snapshot sends it, or #endResume does when nothing changed.
    topic.stats = { bytes, frame, unsent: !send };
    topic.statsCheckpoint = checkpoint;
    if (send) for (const client of topic.clients) this.#send(client, bytes);
  }

  #releaseTopics(client: Client, pools: readonly string[]): void {
    client.pools = client.pools.filter((pool) => !pools.includes(pool));
    for (const pool of pools) {
      client.resume.delete(pool);
      const topic = this.#topics.get(pool);
      if (!topic) continue;
      topic.clients.delete(client);
      this.#releaseEmptyTopic(pool, topic);
    }
  }

  #releaseEmptyTopic(pool: string, topic: Topic): void {
    if (topic.clients.size || topic.cueClients.size || topic.lane) {
      return;
    }
    clearTimeout(topic.deadline);
    clearTimeout(topic.retry);
    this.#topics.delete(pool);
    if (this.#ready && !this.#ending) {
      this.#subscribe("unsubscribe", [pool]);
    }
    // A freed topic goes to a lane pool the full table turned away.
    if (this.#lanes?.listening && this.#lanePools.size < this.#laneWanted.length) this.#syncLanePools();
  }

  #send(client: Client, data: Uint8Array): void {
    if (!this.#clients.has(client)) return;
    if (data.byteLength > B.maxChunkBytes || !client.sink.send(data)) {
      client.stop();
    }
  }

  #beat(): void {
    if (!this.#ready) {
      // Old browsers reconnect after a 9 s heartbeat silence: keep them for a short upstream loss.
      if (this.#lostAt !== undefined && Date.now() - this.#lostAt < LOSS_HEARTBEAT_MS)
        this.#sendHeartbeat();
      return;
    }
    try {
      this.#syncCoinSwaps();
      this.#judgeProgress();
      // Its pong waits behind a long replay. The upstream is alive, so browsers must not give up on it.
      if (this.#pongDeadline !== undefined && this.#heard) this.#sendHeartbeat();
      this.#ping();
    } catch {
      this.#end("upstream-unavailable");
    }
  }

  /** A tab that follows prices also gets their checkpoint's time: a quiet price sends no event of its own. */
  #sendHeartbeat(): void {
    this.#beatAt = Date.now();
    this.#heard = false;
    const prices = this.#prices?.clock();
    const priced = prices ? event("heartbeat", { prices }) : HEARTBEAT;
    for (const client of this.#clients) this.#send(client, client.prices ? priced : HEARTBEAT);
  }

  #ping(): void {
    if (!this.#socket || this.#pongDeadline !== undefined) return;
    // A ping during handshake can land just before an interval tick.
    this.#awaitPong();
    this.#socket.send(JSON.stringify({ op: "ping" }));
  }

  #awaitPong(): void {
    clearTimeout(this.#pongDeadline);
    this.#pongDeadline = setTimeout(() => this.#end("upstream-silent"), 2 * B.heartbeatMs);
  }

  #subscribe(
    op: "subscribe" | "unsubscribe",
    pools: readonly string[],
    includeActivity = false,
  ): void {
    const batches = this.#sendTopics(op, [
      ...(includeActivity ? ["activity"] : []),
      ...pools.map((pool) => `pool:${pool}`),
    ]);
    if (!this.#socket || op === "unsubscribe") return;
    // The snapshot deadline runs from the upstream subscribe, never from a pending handshake. The reader answers
    // in order: each operation has its own time after the resumes and the batches before it.
    let wait = FENCE_MS * this.#resumes.length;
    for (const batch of batches) {
      wait += FENCE_MS;
      for (const pool of batch.filter((topic) => topic.startsWith("pool:")).map((topic) => topic.slice(5))) {
        this.#owed.set(pool, (this.#owed.get(pool) ?? 0) + 1);
        const topic = this.#topics.get(pool);
        if (topic && !topic.fence && !topic.deadline) topic.deadline = setTimeout(() => this.#refence(pool), wait);
      }
    }
  }

  /** Sends the topics, and gives them as the operations that took them. */
  #sendTopics(op: "subscribe" | "unsubscribe", wanted: readonly string[], requestId?: number): (readonly string[])[] {
    const batches = [...operations(wanted, (topics) => ({ op, topics, request_id: requestId }))];
    try {
      for (const { text } of batches) this.#socket?.send(text);
    } catch {
      this.#end("upstream-unavailable");
    }
    return batches.map(({ topics }) => topics);
  }

  #open(): void {
    if (this.#lostAt === undefined) this.#beatAt = Date.now();
    try {
      const socket = this.#connect();
      this.#socket = socket;
      this.#handshake = setTimeout(
        () => this.#end("handshake-timeout"),
        10_000,
      );
      socket.onclose = socket.onerror = () => {
        if (this.#socket === socket) this.#end("upstream-unavailable");
      };
      socket.onmessage = ({ data }) => {
        if (this.#socket !== socket) return;
        // It is not silent while it answers: the pong comes after everything asked before its ping.
        if (this.#pongDeadline !== undefined) this.#awaitPong();
        this.#heard = true;
        this.#receive(socket, data);
        // The next beat would come too late for browsers.
        if (this.#ready && this.#heard && Date.now() - this.#beatAt > B.heartbeatTimeoutMs - B.heartbeatMs) this.#sendHeartbeat();
      };
    } catch {
      this.#end("upstream-unavailable");
    }
  }

  #receive(socket: RelaySocket, data: unknown): void {
    try {
      if (typeof data !== "string" || data.length > B.maxUpstreamFrameChars)
        throw new Error();
      const frame = object(JSON.parse(data));
      if (this.#control(socket, frame)) return;
      if (!this.#ready) throw new Error();
      this.#market(frame);
    } catch (error) {
      // A frame no pool can be blamed for drops the upstream only; browsers stay.
      this.#end(error instanceof Fatal ? "contract-violation" : "upstream-invalid");
    }
  }

  #control(socket: RelaySocket, frame: Frame): boolean {
    switch (frame.type) {
      case "hello":
        this.#greet(frame);
        return true;
      case "pong":
        this.#pong(socket, frame);
        return true;
      case "discovery":
        this.#discovery(frame);
        return true;
      case "snapshot":
        if (typeof frame.topic !== "string" || !frame.topic.startsWith(COIN_SWAPS_PREFIX)) return false;
        this.#coinSwapSnapshot(frame, frame.topic.slice(COIN_SWAPS_PREFIX.length));
        return true;
      case "coin_swap":
        this.#coinSwap(frame);
        return true;
      case "resume_complete":
        // The pool's trailing snapshot ends its resume (`#market`); its deadline runs until then.
        this.#resumes.shift();
        return true;
      case "error":
        this.#error(frame);
        return true;
      case "snapshot_unavailable":
        this.#snapshotUnavailable(frame);
        return true;
      case "resync_required":
        // `too_old` answers one resume; the connection stays open.
        if (frame.reason === "too_old" && this.#resumes.length) {
          this.#resumeFailed(this.#resumes.shift()!);
          return true;
        }
        this.#end("upstream-resync");
        return true;
      case "reconnect":
        this.#end("upstream-resync");
        return true;
      case "activity":
      case "presale_lifecycle":
      case "metadata":
        this.#activity(frame);
        return true;
      case "presale_trade":
      case "presale_pool_swap":
        this.#presale(frame);
        return true;
      default:
        return false;
    }
  }

  #greet(frame: Frame): void {
    if (
      this.#ready ||
      frame.protocol !== 1 ||
      deploymentMismatch(parseInfraProvenance(frame.provenance), this.#expected)
    )
      throw new Fatal();
    // An older reader names no limit and takes 200.
    this.#maxTopics = safeCount(frame.max_topics) ? Math.max(0, Number(frame.max_topics) - SPARE_TOPICS) : B.maxTopics;
    this.#shed();
    if (!this.#socket) return;
    this.#ready = true;
    // The ping below has its own deadline.
    clearTimeout(this.#handshake);
    this.#handshake = undefined;
    this.#coinSwapsSupported = frame.coin_swaps === true;
    this.#coinSwapCoverageSupported = frame.coin_swap_coverage === true;
    this.#hello = { type: "hello", provenance: frame.provenance, heartbeat: true, heartbeat_ms: B.heartbeatMs, set: true, trade_cues: true, coin_tape: true, ...(this.#prices && { price_status: true }), ...(frame.discovery === true ? { discovery: true } : {}), ...(this.#lanes ? { home_lanes: true } : {}) };
    const hello = event("hint", this.#hello);
    const homeRankHello = event("hint", { ...this.#hello, home_rank: true });
    for (const client of this.#clients) {
      if (client.activity || client.wantsHomeRank) this.#send(client, client.homeRank ? homeRankHello : hello);
      this.#syncHomeRank(client);
    }
    this.#readyAt = Date.now();
    this.#rejoin();
    if (!this.#socket) return;
    this.#helloPending = true;
    this.#ping();
  }

  /**
   * A reader can take fewer topics than the last one did, as after its rollback. Pools held only for the lanes
   * go first, then the newest browsers that hold any: each reconnects, and one that no longer fits reads on a timer.
   */
  #shed(): void {
    this.#holdingLanes(() => {
      this.#reclaimLaneTopics(0, new Set());
      for (const client of [...this.#clients].reverse()) {
        if (this.#topics.size + this.#coinSwaps.size <= this.#maxTopics) return;
        if (!client.pools.length && !client.cuePools.length && !client.cueCoins.length && !client.swapCoin) continue;
        this.#send(client, event("resync", { reason: "upstream-resync" }));
        client.stop();
        // A pool the lanes shared with it can go now.
        this.#reclaimLaneTopics(0, new Set());
      }
    });
  }

  /** Subscribes this upstream to every pool: one it lost mid-stream resumes, any other starts from a snapshot. */
  #rejoin(): void {
    const groups = Map.groupBy(this.#topics, ([, topic]) => (topic.resuming ? topic.resumeFrom : undefined));
    const poolsFrom = (from: string | undefined) => (groups.get(from) ?? []).map(([pool]) => pool);
    // Resumes go first: the reader answers in order, so an `error` while resumes are pending is a resume's.
    for (const from of groups.keys()) if (from !== undefined && this.#socket) this.#resume(poolsFrom(from), from);
    this.#subscribe("subscribe", poolsFrom(undefined), true);
  }

  #pong(socket: RelaySocket, frame: Frame): void {
    if (!this.#ready) throw new Error();
    if (this.#pongDeadline === undefined) return;
    clearTimeout(this.#pongDeadline);
    this.#pongDeadline = undefined;
    if (safeCount(frame.market_checkpoint)) {
      this.#watched = true;
      this.#marketProgress(Number(frame.market_checkpoint));
    }
    if (this.#coinSwapCoverageSupported) this.#checkCoinCoverage(frame);
    // The reader answers in order: the hello subscribe was taken.
    this.#helloPending = false;
    if (this.#reopenAttempt && Date.now() - this.#readyAt >= STABLE_MS) this.#reopenAttempt = 0;
    if (this.#hintReady) {
      this.#feedPending = false;
      // Confirm the upstream is alive before resetting the browser's deadline.
      this.#sendHeartbeat();
      return;
    }
    this.#finishHandshake(socket, frame.activity_checkpoint);
  }

  #checkCoinCoverage(frame: Frame): void {
    const parsed = marketCoinSwapCoverageSchema.safeParse(frame.coin_swap_coverage);
    const coverage = parsed.success ? parsed.data : null;
    for (const [coin, topic] of this.#coinSwaps) {
      if (!topic.transport) continue;
      if (!coverage) {
        this.#clearCoinTape(coin, topic);
      } else if (!topic.tape || topic.tape.fromCheckpoint !== coverage.from_checkpoint) {
        // A newly visible migration or a changed interval needs a new, same-cut snapshot.
        this.#retryCoinSwap(coin, Date.now());
      } else if (typeof frame.market_checkpoint === "number" && safeCount(frame.market_checkpoint)) {
        // The reader queues every delivered frame through this watermark before the pong.
        const through = Math.min(frame.market_checkpoint, coverage.through_checkpoint);
        if (through <= topic.tape.completeCheckpoint) continue;
        topic.tape.completeCheckpoint = through;
        topic.tape.checkpoint = Math.max(topic.tape.checkpoint, through);
        topic.tape.encoded = undefined;
      }
    }
  }

  #finishHandshake(socket: RelaySocket, activityCheckpoint: unknown): void {
    if (safeCount(activityCheckpoint)) {
      this.#presaleCheckpoint = Math.max(this.#presaleCheckpoint ?? -1, Number(activityCheckpoint));
    }
    this.#hintReady = true;
    this.#syncDiscovery();
    if (socket !== this.#socket) return;
    clearTimeout(this.#handshake);
    this.#handshake = undefined;
    if (this.#lostAt !== undefined) {
      this.#lostAt = undefined;
      this.#broadcast({ state: "fresh" });
      // A reader that names no market checkpoint, as after a rollback, cannot say it is behind.
      if (!this.#watched) this.#behind = undefined;
      // Back, but no further than before the loss.
      if (this.#behind) this.#broadcast({ state: this.#behind });
    }
    const pong = event("hint", this.#hintPong(false));
    const presalePong = event("hint", this.#hintPong(true));
    for (const client of this.#clients)
      if (client.activity) this.#send(client, client.presale ? presalePong : pong);
    this.#feedPending = true;
    socket.send(JSON.stringify({ op: "subscribe", topics: ["feed"] }));
    this.#syncCoinSwaps();
    this.#ping();
  }

  #hintPong(presale: boolean): Frame {
    return {
      type: "pong",
      ...(presale && this.#presaleCheckpoint !== null ? { presale_checkpoint: this.#presaleCheckpoint } : {}),
    };
  }

  #activity(frame: Frame): void {
    if (!this.#hintReady) return;
    const hint = hintOf(frame);
    if (hint) this.#hint(hint);
  }

  #presale(frame: Frame): void {
    const parsed = presaleMarketFrameSchema.safeParse(frame);
    if (!parsed.success) return;
    const checkpoint = Number(parsed.data.cursor.split(":", 1)[0]);
    if (!Number.isSafeInteger(checkpoint)) return;
    this.#presaleCheckpoint = Math.max(this.#presaleCheckpoint ?? -1, checkpoint);
    const clients = this.#presales.get(parsed.data.presale_id);
    if (!this.#hintReady || !clients?.size) return;
    const bytes = event("presale", parsed.data);
    for (const client of clients) this.#send(client, bytes);
  }

  #market(frame: Frame): void {
    if (
      !["snapshot", "trade", "candle_closed", "lifecycle", "opening_round", "coin_stats"].includes(
        String(frame.type),
      )
    )
      return;
    const pool = marketPool(frame);
    if (frame.type === "snapshot") this.#answered(pool);
    const topic = this.#topics.get(pool);
    // An unsubscribe can race with already queued, still valid upstream frames.
    if (!topic || topic.retry) return;
    try {
      this.#poolFrame(pool, topic, frame);
    } catch (error) {
      if (error instanceof Fatal) throw error;
      // A bad frame for one pool: drop it and fence that pool again; every other pool streams on.
      this.#refence(pool);
    }
  }

  /** One subscribe of the pool got its answer. */
  #answered(pool: string): void {
    const owed = (this.#owed.get(pool) ?? 0) - 1;
    if (owed > 0) this.#owed.set(pool, owed);
    else this.#owed.delete(pool);
  }

  #poolFrame(pool: string, topic: Topic, frame: Frame): void {
    const cursor = validateEnvelope(frame, this.#expected);
    if (frame.type === "coin_stats") return this.#stats(topic, frame);
    const devHealth = snapshotDevHealth(pool, frame);
    if (topic.resuming && !this.#endResume(pool, topic, frame, cursor, devHealth)) return;
    // The reader snapshots every pool it streams: a frame before the snapshot is in it.
    if (frame.type !== "snapshot" && !topic.fence) return;
    if (topic.cursor && compareEventCursors(cursor, topic.cursor) < 0)
      throw new Error();
    validateMarketBody(frame);
    if (
      topic.cursor &&
      frame.type !== "snapshot" &&
      compareEventCursors(cursor, topic.cursor) === 0
    )
      return;
    topic.round = openingRound(frame, topic.round);
    this.#deliver(pool, topic, frame, cursor, devHealth);
    // Only a frame that was good to the end is progress.
    this.#marketProgress(Number(frame.checkpoint));
    if (!this.#latest || compareEventCursors(cursor, this.#latest) > 0) [this.#through, this.#latest] = [this.#latest, cursor];
  }

  /** True when a resuming pool's frame should be delivered: only a snapshot after a change while away. */
  #endResume(pool: string, topic: Topic, frame: Frame, cursor: string, devHealth?: PoolDevHealth): boolean {
    if (frame.type !== "snapshot") {
      // Replayed frames lack their state; the browser gets them through the snapshot's new fence.
      if (!topic.cursor || compareEventCursors(cursor, topic.cursor) > 0) {
        topic.resumeChanged = true;
        markUntaped(topic, cursor, frame.type);
      }
      return false;
    }
    const changed = topic.resumeChanged;
    clearTimeout(topic.deadline);
    Object.assign(topic, { deadline: undefined, resuming: false, resumeChanged: false });
    // A rollout or a holder update can change the totals without advancing the pool cursor. The reader replays
    // no opening round frame: a bid from meanwhile is only in this snapshot.
    if (changed === true || !isDeepStrictEqual(topic.fence?.dev_health, devHealth) || !isDeepStrictEqual(topic.round, openingRound(frame))) return true;
    settleStats(topic, frame, true);
    // Nothing happened while upstream was away. Only browsers waiting to resume need their fence.
    for (const client of topic.clients) if (client.resume.has(pool)) this.#catchUp(client, pool, topic);
    if (topic.stats?.unsent) for (const client of topic.clients) this.#send(client, topic.stats.bytes);
    if (topic.stats) topic.stats.unsent = false;
    return false;
  }

  /** Fences the pool at a snapshot's cursor and tells its clients. */
  #fence(pool: string, topic: Topic, at: FencePoint, snapshot: Frame): void {
    clearTimeout(topic.retry);
    Object.assign(topic, { retry: undefined, recovering: false, missing: false, fencedAt: Date.now() });
    const previousTrade = topic.trades?.[0]?.cursor;
    settleStats(topic, snapshot, false);
    const trades = snapshot.trades;
    topic.trades = Array.isArray(trades) ? trades.map((trade) => object(withoutLabels(trade))) : [];
    topic.cursor = at.cursor;
    topic.fence = fenceStatus(pool, at, topic);
    clearTimeout(topic.deadline);
    topic.deadline = undefined;
    topic.ring = [];
    topic.ringBytes = 0;
    topic.floor = at.cursor;
    if (topic.stats) topic.stats.unsent = false;
    for (const client of topic.clients) {
      const resumed = client.resume.get(pool);
      const from = resumed ?? (typeof previousTrade === "string" ? previousTrade : undefined);
      client.resume.delete(pool);
      this.#sendTapeFence(client, pool, topic, from, resumed !== undefined);
      if (topic.stats) this.#send(client, topic.stats.bytes);
    }
  }

  #deliver(pool: string, topic: Topic, frame: Frame, cursor: string, devHealth?: PoolDevHealth): void {
    topic.priceMissing = priceMissing(frame) ?? topic.priceMissing;
    const at = { checkpoint: frame.checkpoint, cursor, provenance: frame.provenance };
    if (frame.type === "snapshot") {
      // Only a snapshot vouches for these totals. A later market event replaces the fence without them.
      this.#fence(pool, topic, { ...at, devHealth }, frame);
    } else {
      topic.cursor = cursor;
      topic.fence = fenceStatus(pool, at, topic);
      const { coin_swap_source: coinSwapSource, ...marketFrame } = frame;
      const bytes = event("market", stampRelay(withoutLabels(marketFrame), Date.now()), cursor);
      if (bytes.byteLength > B.maxChunkBytes) throw new Error("frame-too-large");
      this.#remember(topic, cursor, bytes, frame.type);
      if (topic.lane && frame.type === "lifecycle" && pool.startsWith("blast_curve:") && frame.replayed !== true && safeCount(frame.checkpoint) && safeCount(frame.timestamp_ms))
        this.#lanes?.lifecycle(pool, frame.lifecycle, Number(frame.checkpoint), Number(frame.timestamp_ms));
      if (frame.type === "trade") this.#trade(pool, topic, frame, coinSwapSource);
      for (const client of topic.clients) this.#send(client, bytes);
    }
  }

  #trade(pool: string, topic: Topic, frame: Frame, coinSwapSource: unknown): void {
    const trade = object(frame.trade);
    topic.trades = [object(withoutLabels(trade)), ...(topic.trades ?? [])].slice(0, 50);
    if (topic.cueClients.size && frame.replayed !== true) this.#tradeCue(pool, topic.cueClients, trade, coinSwapSource);
  }

  #tradeCue(pool: string, clients: ReadonlySet<Client>, trade: Frame, source: unknown): void {
    if (trade.kind !== "swap" || source === "alternate") {
      return;
    }
    const cue = marketTradeCueSchema.safeParse({
      coin_type: trade.coin,
      cursor: trade.cursor,
      side: trade.side,
      timestamp_ms: trade.timestamp_ms,
      pool_key: pool,
      quote_type: trade.quote,
      quote_atoms: trade.quote_amount,
      usd: trade.volume_usd,
    });
    if (!cue.success || !indexedPoolCoin(cue.data.coin_type)?.poolKeys.some((key) => key === pool)) {
      return;
    }
    const topic = this.#coinSwaps.get(cue.data.coin_type);
    // A trade ahead of the current coin snapshot is history for that subscription.
    if (source === "canonical" && topic?.request) return;
    if (topic && !this.#claimCue(topic, cue.data)) return;
    const bytes = event("trade_cue", cue.data);
    for (const client of clients) {
      this.#send(client, bytes);
    }
  }

  #remember(topic: Topic, cursor: string, bytes: Uint8Array, type: unknown): void {
    markUntaped(topic, cursor, type);
    const now = Date.now();
    topic.ring.push({ cursor, bytes, at: now });
    topic.ringBytes += bytes.byteLength;
    while (
      topic.ring.length > RESUME_RING.frames ||
      topic.ringBytes > RESUME_RING.bytes ||
      topic.ring[0]!.at < now - RESUME_RING.ms
    ) {
      const dropped = topic.ring.shift()!;
      topic.ringBytes -= dropped.bytes.byteLength;
      topic.floor = dropped.cursor;
    }
  }

  /** The frames after `from` if the ring holds all of them and they fit one replay; else null. */
  #missed(topic: Topic, from: string | undefined) {
    if (!from || !topic.floor || !topic.cursor) return null;
    if (compareEventCursors(from, topic.floor) < 0 || compareEventCursors(from, topic.cursor) > 0) return null;
    const frames = topic.ring.filter((frame) => compareEventCursors(frame.cursor, from) > 0);
    if (frames.some((frame) => frame.at < Date.now() - RESUME_RING.ms)) return null;
    const bytes = frames.reduce((total, frame) => total + frame.bytes.byteLength, 0);
    return bytes > RESUME_RING.replayBytes ? null : { from, frames, bytes };
  }

  /** The newest position a fenced pool has every frame up to: its own newest, or the one all pools share. */
  #heldThrough(pool: string, { cursor }: Topic): string | undefined {
    if (!cursor || !this.#through || this.#owed.has(pool)) return cursor;
    return compareEventCursors(this.#through, cursor) > 0 ? this.#through : cursor;
  }

  /**
   * Resumes fenced pools from the position they share, as many to one operation as fit: the reader reads its
   * log once for each operation, not once for each pool. It answers the operations in order.
   */
  #resume(pools: readonly string[], from: string): void {
    try {
      for (const { topics, text } of operations(pools.map((pool) => `pool:${pool}`), (topics) => ({ op: "subscribe", topics, cursor: from }))) {
        this.#socket?.send(text);
        const batch = topics.map((topic) => topic.slice(5));
        // Each operation has its own time after the ones before it.
        const wait = FENCE_MS * this.#resumes.push(batch);
        for (const pool of batch) {
          this.#owed.set(pool, 1);
          this.#topics.get(pool)!.deadline = setTimeout(() => this.#refence(pool), wait);
        }
      }
    } catch {
      this.#end("upstream-unavailable");
    }
  }

  /**
   * The pool lost its fence (no fence in time, a failed or too old resume, a bad frame, or the
   * reader could not snapshot it): its browsers are told `recovering` and keep their socket, and
   * the relay subscribes it fresh after a backoff. The next snapshot fences it
   * again, and browsers refetch history on the new fence. Unsubscribing first makes a reader that
   * already holds the topic send a new snapshot.
   */
  #refence(pool: string): void {
    const lost = this.#loseFence(pool);
    if (lost) this.#retry(pool, lost.topic, lost.wait);
  }

  /**
   * Ends the pool's fence, tells its browsers and picks how long its next subscribe waits. Telling its last
   * browser can find that one too slow and drop it, and the pool with it.
   */
  #loseFence(pool: string): { topic: Topic; wait: number } | undefined {
    const stable = this.#topics.get(pool)?.fencedAt;
    const topic = this.#unfence(pool);
    if (!topic) return undefined;
    if (stable !== undefined && Date.now() - stable >= STABLE_MS) topic.attempt = 0;
    // A pool the reader knows again: a later `not_found` tells browsers `unavailable` again.
    topic.missing = false;
    if (!topic.recovering) {
      topic.recovering = true;
      this.#tell(topic, { state: "recovering", pool_key: pool });
    }
    const attempt = topic.attempt ?? 0;
    topic.attempt = attempt + 1;
    return { topic, wait: RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]! };
  }

  /**
   * The reader subscribed none of the resume's pools: they start over together, each from a new snapshot. One may
   * already be re-fencing for another reason.
   */
  #resumeFailed(pools: readonly string[]): void {
    for (const pool of pools) this.#answered(pool);
    const resuming = pools.filter((pool) => this.#topics.get(pool)?.resuming);
    const lost = resuming.flatMap((pool) => {
      const retry = this.#loseFence(pool);
      return retry ? [{ pool, ...retry }] : [];
    }).filter(({ pool, topic }) => this.#topics.get(pool) === topic);
    this.#subscribe("subscribe", lost.filter(({ wait }) => !wait).map(({ pool }) => pool));
    for (const { pool, topic, wait } of lost) if (wait) this.#retry(pool, topic, wait);
  }

  /** The reader does not know the pool: only its browsers are told, and it is asked again later. */
  #missing(pool: string): void {
    const topic = this.#unfence(pool);
    if (!topic) return;
    topic.recovering = false;
    if (!topic.missing) {
      topic.missing = true;
      this.#tell(topic, { state: "unavailable", pool_key: pool });
    }
    this.#retry(pool, topic, MISSING_RETRY_MS);
  }

  /**
   * Drops the pool's fence and its timers. A pending resume stays in `#resumes` until the reader
   * answers it, so later answers still pair with their own pools.
   */
  #unfence(pool: string): Topic | undefined {
    const topic = this.#topics.get(pool);
    if (!topic) return undefined;
    if (topic.stats) topic.stats.lost = true;
    clearTimeout(topic.deadline);
    clearTimeout(topic.retry);
    Object.assign(topic, {
      deadline: undefined, retry: undefined, fence: undefined, cursor: undefined, floor: undefined,
      ring: [], ringBytes: 0, trades: undefined, resuming: false, resumeChanged: false, priceMissing: undefined, fencedAt: undefined,
    });
    return topic;
  }

  /** Frees the reader's topic now and subscribes again after `wait`; an upstream loss re-subscribes it on hello instead. */
  #retry(pool: string, topic: Topic, wait: number): void {
    if (!this.#ready || this.#topics.get(pool) !== topic) return;
    this.#subscribe("unsubscribe", [pool]);
    topic.retry = setTimeout(() => {
      topic.retry = undefined;
      if (this.#ready && this.#topics.get(pool) === topic) this.#subscribe("subscribe", [pool]);
    }, wait);
  }

  /**
   * An `error`. One naming its topics answers those topics. Without topics (an older reader) it
   * answers the feed subscribe, then the oldest pending resume; a `not_ready` one answers the
   * pool subscribes still waiting for a fence. Anything else reconnects the upstream.
   */
  #error(frame: Frame): void {
    if (frame.request_id !== undefined) return this.#coinSwapError(frame);
    if (Array.isArray(frame.topics)) return this.#topicsError(frame.topics);
    if (this.#feedPending) {
      this.#feedPending = false;
      return;
    }
    if (this.#resumes.length) return this.#resumeFailed(this.#resumes.shift()!);
    // A refused hello subscribe carried activity as well as pools.
    if (this.#helloPending) return this.#end("upstream-resync");
    const error = frame.error;
    if (error && typeof error === "object" && (error as Frame).code === "not_ready") {
      for (const [pool, topic] of this.#topics) if (!topic.fence && topic.deadline !== undefined) this.#refence(pool);
      return;
    }
    this.#end("upstream-resync");
  }

  #coinSwapError(frame: Frame): void {
    const names = Array.isArray(frame.topics) ? new Set(frame.topics) : undefined;
    const retryAt = Date.now() + MISSING_RETRY_MS;
    for (const [coin, topic] of this.#coinSwaps) {
      if (topic.request?.id === frame.request_id && (!names || names.has(COIN_SWAPS_PREFIX + coin))) {
        this.#retryCoinSwap(coin, retryAt);
      }
    }
  }

  #topicsError(topics: unknown[]): void {
    // Activity has no per-topic retry: only a new upstream subscribes it again.
    if (topics.includes("activity")) return this.#end("upstream-resync");
    if (topics.includes("feed")) this.#feedPending = false;
    const pools = topics.flatMap((topic) => typeof topic === "string" && topic.startsWith("pool:") ? [topic.slice(5)] : []);
    // An error that answers a pending resume names all of its pools.
    const index = this.#resumes.findIndex((batch) => batch.some((pool) => pools.includes(pool)));
    if (index >= 0) return this.#resumeFailed(this.#resumes.splice(index, 1)[0]!);
    for (const pool of pools) {
      this.#answered(pool);
      this.#refence(pool);
    }
  }

  /** The reader could not snapshot one pool: `not_found` means it does not know it; otherwise try again. */
  #snapshotUnavailable(frame: Frame): void {
    if (typeof frame.topic !== "string") return;
    if (frame.topic.startsWith(COIN_SWAPS_PREFIX)) {
      const coin = frame.topic.slice(COIN_SWAPS_PREFIX.length);
      const topic = this.#coinSwaps.get(coin);
      if (topic?.request && frame.request_id === topic.request.id) {
        this.#retryCoinSwap(coin, Date.now() + MISSING_RETRY_MS);
      }
      return;
    }
    if (!frame.topic.startsWith("pool:")) return;
    const pool = frame.topic.slice(5);
    this.#answered(pool);
    if (frame.reason === "not_found") this.#missing(pool);
    else this.#refence(pool);
  }

  /**
   * Market progress: a market frame or a pong with a newer checkpoint than any before it. A snapshot for a new
   * viewer, or a replayed frame, repeats an old one. After `LATE_MS` without progress, browsers are told the
   * stream is `late`, after `STALE_MS` that it is `stale`, and `fresh` once it moves.
   */
  #marketProgress(checkpoint: number): void {
    if (checkpoint <= this.#progressed) return;
    this.#progressed = checkpoint;
    this.#progressAt = Date.now();
    if (!this.#behind) return;
    this.#behind = undefined;
    this.#broadcast({ state: "fresh" });
  }

  /** Only a reader whose pongs carry `market_checkpoint` can fall behind: a quiet market is not a fault. */
  #judgeProgress(): void {
    if (!this.#watched) return;
    const quietFor = Date.now() - this.#progressAt;
    if (quietFor <= LATE_MS) return;
    const behind = quietFor > STALE_MS ? "stale" : "late";
    if (behind === this.#behind) return;
    this.#behind = behind;
    this.#broadcast({ state: behind });
  }

  #tell(topic: Topic, status: Frame): void {
    const bytes = event("status", status);
    for (const client of topic.clients) this.#send(client, bytes);
  }

  #broadcast(status: Frame): void {
    const bytes = event("status", status);
    for (const client of this.#clients) this.#send(client, bytes);
  }

  #hint(frame: Frame): void {
    const bytes = event("hint", frame);
    // A hint is a signal: an oversized one is dropped, never the stream.
    if (bytes.byteLength > ACTIVITY_HINT_STREAM_BUDGET.maxChunkBytes) return;
    for (const client of this.#clients)
      if (client.activity) this.#send(client, bytes);
  }

  #end(reason: string): void {
    if (UPSTREAM_LOSS.has(reason) && this.#clients.size) return this.#lose();
    this.#ending = true;
    for (const client of [...this.#clients]) {
      this.#send(client, event("resync", { reason }));
      client.stop();
    }
    this.#disconnect();
    this.#ending = false;
  }

  /**
   * The upstream dropped: browsers stay connected, are told `recovering` (and `fresh` once a new
   * upstream is ready) and keep their heartbeat for `LOSS_HEARTBEAT_MS`, while the relay
   * reconnects and resumes every fenced pool from its cursor.
   */
  #lose(): void {
    if (this.#lostAt === undefined) {
      this.#lostAt = Date.now();
      this.#broadcast({ state: "recovering" });
    }
    for (const [pool, topic] of this.#topics) {
      clearTimeout(topic.deadline);
      clearTimeout(topic.retry);
      topic.deadline = undefined;
      topic.retry = undefined;
      topic.resumeChanged = false;
      if (topic.stats) topic.stats.lost = true;
      // A pool whose last resume never ended still needs everything from where that one started.
      if (!topic.resuming) topic.resumeFrom = this.#heldThrough(pool, topic);
      topic.resuming = topic.fence !== undefined;
    }
    this.#closeUpstream();
    const delay = Math.min(5_000, 250 * 2 ** this.#reopenAttempt++) * (1 + Math.random() / 2);
    this.#reopen = setTimeout(() => {
      this.#reopen = undefined;
      if (!this.#clients.size) return;
      this.#open();
    }, delay);
  }

  #disconnect(): void {
    clearInterval(this.#heartbeat);
    clearTimeout(this.#reopen);
    this.#heartbeat = undefined;
    this.#reopen = undefined;
    this.#reopenAttempt = 0;
    for (const topic of this.#topics.values()) {
      clearTimeout(topic.deadline);
      clearTimeout(topic.retry);
    }
    this.#topics.clear();
    this.#lanePools.clear();
    this.#coinSwaps.clear();
    this.#lostAt = undefined;
    this.#behind = undefined;
    // The next reader may take more than the last one.
    this.#maxTopics = B.maxTopics;
    this.#closeUpstream();
  }

  #closeUpstream(): void {
    clearTimeout(this.#handshake);
    this.#handshake = undefined;
    this.#resumes = [];
    const socket = this.#socket;
    this.#socket = null;
    this.#ready = false;
    this.#coinSwapsSupported = false;
    this.#coinSwapCoverageSupported = false;
    this.#coinSwapRequest = 0;
    for (const topic of this.#coinSwaps.values()) {
      topic.tape = undefined;
      topic.request = undefined;
      topic.retryAt = undefined;
      topic.transport = undefined;
    }
    this.#hello = null;
    for (const client of this.#clients) this.#syncHomeRank(client);
    this.#hintReady = false;
    this.#discovering = false;
    this.#clearDiscovery();
    this.#presaleCheckpoint = null;
    this.#feedPending = false;
    this.#watched = false;
    this.#latest = undefined;
    this.#through = undefined;
    this.#owed.clear();
    this.#helloPending = false;
    clearTimeout(this.#pongDeadline);
    this.#pongDeadline = undefined;
    if (socket) {
      socket.onclose = socket.onerror = socket.onmessage = null;
      socket.close();
    }
  }
}
