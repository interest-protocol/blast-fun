import { StreamPrices, type StreamPriceFrame } from "./stream-prices.ts";
import { EVENT_CURSOR, compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { homeRankSnapshotSchema, type HomeRankSnapshot } from "@blast/core/web/contracts/home-rank.ts";
import { APP_HOME_COLUMNS, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { applyHomeLaneFrame, EMPTY_HOME_LANE, homeLaneFrameSchema, type HomeLaneState, type HomeLaneView } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { COIN_SWAP_TAPE_LIMIT, coinStatsFrameSchema, displayPriceCoinSchema, displayPriceClockSchema, displayPriceFrameSchema, marketTradeCueSchema, marketCoinTapeFrameSchema, MARKET_STREAM_BUDGET, MARKET_STREAM_PATH, type CoinStatsFrame, type DisplayPriceFrame, type MarketCoinSwap, type MarketCoinTapeFrame, type MarketTradeCue } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { parsePriceString } from "@blast/core/modules/launchpad-contract/decimal.ts";
import { deploymentMismatch, parseInfraProvenance, type ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { CANDLE_INTERVALS, type NativeCandleInterval, type MigrationMarker, type PoolTrade } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { poolDevHealth, type PoolDevHealth } from "@blast/core/modules/launchpad-contract/pool-dev-health.ts";
import { parseOpeningRound } from "@blast/core/modules/launchpad-contract/activity.ts";
import { parseDiscoveryResponse, type DiscoveryResponse } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { parsePoolTradesPage } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { createQuoteTypes } from "@blast/core/web/contracts/create.ts";
import { normalizeStructTag } from "@mysten/sui/utils";

import { parseChartFrame, type ChartFrame } from "./chart/chart-live-model.ts";
import { publishChartRound } from "./chart/chart-live-round.ts";
import { beginMarketHints, hasHintDemand } from "#web/lib/live-stream/market-hints.ts";
import { createLiveTiming, TIMING_SAMPLE_RATE } from "#web/lib/live-stream/live-timing.ts";
import { afterTold, browserPace, pacedSource, tellLanded, type PaceClock } from "./paced-source.ts";
import { browserConnectivity, browserLiveSource } from "#web/lib/live-stream/live-socket-source.ts";
import { presaleMarketFrameSchema, type PresaleMarketFrame } from "@blast/core/modules/live/presale-market-frames.ts";

/**
 * A pool's state on the tab's market stream. Only `live` and `stale` hold a fence (frames keep
 * following it); every other state voids it, and the pool's screens read it on their own polls.
 * - `live`: fenced, and the relay's upstream is making progress.
 * - `stale`: fenced, but the upstream is lost or lagging; frames may pause, so polls (with jitter) run too.
 * - `recovering`: the relay is fencing this pool again on the same socket (other pools keep streaming).
 * - `unavailable`: the reader does not know the pool (the relay asks again every minute), or the
 *   socket is refused for a while.
 * - `over_budget`: the tab's stream serves other pools (24 initially, up to 50 for a full grid); it clears when a slot frees.
 * - `connecting`, `reconnecting`, `paused`: the socket's own state (opening, backing off, hidden tab).
 */
export type MarketStreamState = "connecting" | "live" | "stale" | "recovering" | "reconnecting" | "paused" | "unavailable" | "over_budget";

/** A pool trade as its frame carried it. `summary` is the frame's pool summary, not validated here. */
export type MarketTrade = Readonly<{ poolKey: string; checkpoint: number; trade: PoolTrade; summary: unknown; historical?: true;
  /** Historical only because the tab was hidden when it arrived: live for a listener that works there (its sound). */
  unseen?: true }>;

export type FenceDetail = Readonly<{ lastEvent: number; /** The newest event itself, where the stream named one of that checkpoint. */ last?: string; devHealth?: PoolDevHealth & { readonly asOf: number }; priceMissing?: true; /** The newest trade without a price, while `priceMissing`. */ unpriced?: string; /** The newest event the stream itself has said the latest price from. A hint says only that a trade was made. */ priced?: string; /** The newest trade the stream told of without its details: whether it has a price is not known from here. */ announced?: string; tapeResumed?: true; /** The last event of a replay that is still to come. */ through?: string }>;

export type MarketStreamListener = Readonly<{
  /**
   * The least ready requested topic. Prices require a usable price and presales require their fence.
   * Screens over several pools use `pool` instead.
   */
  state: (state: MarketStreamState) => void;
  /** One requested pool's state, each time it changes. `silentMs`: how long ago the socket last gave a sign of life. */
  pool?: (poolKey: string, state: MarketStreamState, silentMs?: number) => void;
  /**
   * The pool is live from this checkpoint: every later frame follows, in cursor order, once.
   * `lastEvent`: a checkpoint after which the stream delivers every pool event as a frame (the
   * fence's cursor or a later frame), so a history read that reaches it misses nothing. A pool can
   * be fenced again while it stays live (the relay re-fenced it, or a frame was lost): read again.
   */
  fence?: (poolKey: string, checkpoint: number, detail: FenceDetail) => void;
  /** The newest trade the stream told of and no screen got, without its details or without a price, at once: the pool's next fence can take a while, and never comes from a lost connection. */
  announced?: (poolKey: string, cursor: string) => void;
  /** Every validated frame after the fence; only for subscriptions that name a `migration`. */
  frame?: (frame: ChartFrame, chars: number) => void;
  trade?: (trade: MarketTrade) => void;
  prices?: (frame: StreamPriceFrame) => void;
  tradeCue?: (cue: MarketTradeCue) => void;
  /** The shared recent window after a complete reset or one new chronological row. */
  coinTape?: (swaps: readonly MarketCoinSwap[], fresh: MarketCoinSwap | null, coverage: CoinTapeCoverage) => void;
  /** The coin's latest market stats for a fenced pool; a later one replaces it, and a late subscriber gets the latest. */
  stats?: (frame: CoinStatsFrame) => void;
  homeRank?: (snapshot: HomeRankSnapshot, catchUp: boolean) => void;
  /** A Home lane, whole, after each change; a late subscriber gets the latest. */
  homeLane?: (lane: AppHomeColumn, view: HomeLaneView, datedMetrics: boolean, delta: boolean) => void;
  discovery?: (page: DiscoveryResponse) => void;
  presale?: (frame: PresaleMarketFrame, historical?: boolean) => void;
  presaleReady?: (checkpoint: number | null) => void;
}>;

export type MarketStreamRequest = Readonly<{
  pools: readonly string[];
  priceCoins?: readonly string[];
  presale?: string;
  /** Shared tape for the configured market reader. Requires expected: null. */
  swapCoin?: string;
  homeRank?: true;
  /** The Home lanes to follow: one shared feed per lane, the same bytes for every tab. */
  homeLanes?: readonly AppHomeColumn[];
  discovery?: true;
  expected: ExpectedDeployment | null;
  /** Candle frames are checked against the migration that bounds the chart; omit it for trades only. */
  migration?: () => MigrationMarker | null;
  /** The coin these pools trade, so screens that watch the coin can follow the stream without joining it. */
  coin?: string;
  listener: MarketStreamListener;
}>;

/**
 * A screen that follows one coin's trades without asking for a stream. `live`: every pool of this coin
 * the tab streams is live (and there is one), so a quiet market is known to be quiet; `pools` holds
 * each of those pools' own state. It never changes which pools stream.
 */
export type CoinTradeListener = Readonly<{
  /**
   * `late`: the pools stream, but the market behind them stopped moving a few seconds ago.
   * `from`: `trade` gets every trade of those pools after this checkpoint, up to now; null while one of them is not live.
   * It rises at each new fence, as nothing says what a pool traded before one: a read must reach it to be whole.
   */
  live: (live: boolean, pools?: ReadonlyMap<string, MarketStreamState>, late?: boolean, from?: number | null) => void;
  trade: (trade: MarketTrade) => void;
}>;

export type MarketStreamSubscription = Readonly<{
  /** The pool's state for this subscription; `over_budget` for a pool it did not ask for. */
  state: (poolKey: string) => MarketStreamState;
  /** True while the pool is `live`: its screens need no timer. */
  ready: (poolKey: string) => boolean;
  stop: () => void;
}>;

export interface MarketEventSource {
  addEventListener(type: string, listener: (event: { data?: string }) => void): void;
  /** `failed`: the caller gave up on it at a deadline, so a socket that never spoke counts against the tab. */
  close(failed?: boolean): void;
  /** Sends one message on the open socket; false when it is not open. */
  send(text: string): boolean;
}

export type MarketStreamDependencies = Readonly<{
  createSource: (url: string) => MarketEventSource;
  schedule: (run: () => void, ms: number) => () => void;
  /** Runs after the current task's other subscription changes, so they reconnect once. */
  defer: (run: () => void) => void;
  random: () => number;
  /** The wall clock (`Date.now` by default), which also counts the time a computer slept. */
  now?: () => number;
  visible: () => boolean;
  onVisibilityChange: (listener: () => void) => () => void;
  connectivity?: Readonly<{
    online: () => boolean;
    subscribe: (listener: () => void) => () => void;
  }>;
}>;

/** `pending`: its first replay (the stream's progress so far) has not run yet. */
type Subscriber = { request: MarketStreamRequest; pools: ReadonlySet<string>; priceCoins: ReadonlySet<string>; state: MarketStreamState | null; poolStates: Map<string, MarketStreamState>; pending: boolean };
/** `heard`: from where it was given each pool's trades, and the fence that was said at. */
type Observer = { coin: string; listener: CoinTradeListener; seen: string | null; heard: Map<string, Readonly<{ fenceNo: number; from: number }>> };
/**
 * `coin` survives reconnects: it names the pool, not the connection's progress through it.
 * `lastEvent`: a checkpoint after which every pool event arrives as a frame: the fence's cursor or a later frame.
 * `covered`: the checkpoint the fence's own history read must reach. Every later trade has to come as a frame.
 * `relay`: what the relay last said about an unfenced pool.
 * `awaiting`: the socket does not stream it yet (a `set` will add it); its frames are ignored until the answer.
 * `refences`: local re-fences in a row (bad or oversized frames); `cancelRefence` is the one waiting
 * its backoff, `cancelCalm` resets the count once a fence holds.
 */
type Pool = {
  /** Names its last fence, of all this tab had: an observer that saw another one may have missed trades. */
  fenceNo: number;
  /** Pending activity cursors for this coin page only. Each is cancelled by its trade or the next fence. */
  hinted?: Set<string>;
  hintOverflow?: string;
  /** The newest trade a hint, or a frame nobody could read, named and no frame brought. */
  missing?: string;
  cancelHint?: () => void;
  fence: number | null; covered: number; seen: number; lastEvent: number; cursor: string | null; fencedAt?: string; tradeCursor: string | null; resumeTrade?: string; replayThrough?: string; replaying?: true; tapeResumed?: true; summary: unknown; coin: string | null; devHealth?: FenceDetail["devHealth"]; unpriced?: string; priced?: string; fencePriceMissing?: boolean; stats?: CoinStatsFrame; relay: "waiting" | "recovering" | "unavailable"; awaiting: boolean; refences: number; cancelRefence: (() => void) | null; cancelCalm: (() => void) | null };
/** The topics one socket streams, as the relay names them. */
type Topics = Readonly<{ pools: readonly string[]; priceCoins: readonly string[]; presale: string | null; discovery?: boolean; homeRank?: boolean; homeLanes?: readonly AppHomeColumn[]; tradeCues?: boolean; swapCoin?: string }>;
const NO_TOPICS: Topics = { pools: [], priceCoins: [], presale: null };
/** A presale the tab no longer wants while the socket still streams it: wanted again before the relay drops it, it needs no new pong. */
type LeavingPresale = { id: string; fence: number | null; seen: number };
/**
 * `pools`, `priceCoins`, `presale`: what the tab wants streamed. `held`: what the socket streams (its URL, then
 * each `set` answer); `sent`: the one `set` waiting for its answer. `settable`: the hello said the relay takes `set`.
 * `sent.joins`: that `set` could add pools (none may while `cancelJoinRetry` waits).
 * `leaving`: pools no longer wanted that the socket may still stream. `presaleAwaiting`: the presale waits for a
 * `set` answer, and its pongs are ignored until then.
 * `upstream`: what the relay last said about its own upstream (`recovering` while it reconnects, `stale` while it lags).
 */
type TapeSnapshotFrame = Extract<MarketCoinTapeFrame, { kind: "snapshot" }>;
export type CoinTapeCoverage = Readonly<{ fromCheckpoint: number; throughCheckpoint: number }>;
type CoinTape = CoinTapeCoverage & Readonly<{ swaps: readonly MarketCoinSwap[] }>;
type TapeAssembly = CoinTape & Readonly<{ checkpoint: number; nextPart: number }>;
type Connection = {
  pools: Map<string, Pool>; priceCoins: Set<string>; readyPrices: Set<string>; priceValues: StreamPrices; independentPrices?: boolean; presale?: string; presaleFence: number | null; presaleSeen: number; expected: ExpectedDeployment | null;
  homeRank?: boolean; homeRankSupported?: boolean; rankRevision?: Pick<HomeRankSnapshot, "kind" | "revision">; rankSnapshot?: HomeRankSnapshot;
  homeLanes?: readonly AppHomeColumn[]; homeLanesSupported?: boolean; homeLaneMetricsSupported?: boolean; homeLaneHolderBaselineSupported?: boolean; laneStates: Map<AppHomeColumn, HomeLaneState>;
  homeLaneRecentVolumeSupported?: boolean;
  homeLaneRowStatsSupported?: boolean;
  homeLaneTraderStatsSupported?: boolean;
  /** The relay said the lanes' membership stopped updating (`status` with `home_lanes`). */
  lanesStale?: boolean;
  /**
   * The relay reads the lanes' numbers on their own reader socket (`home_lane_upstream`), and says when they
   * stall with the lanes' status: an outage of the pools' upstream is not the lanes'.
   */
  homeLaneUpstream?: boolean;
  discovery?: boolean; discoverySupported?: boolean; discoveryPages: Map<string, { revision: bigint; page: DiscoveryResponse }>;
  tradeCues?: boolean; tradeCuesSupported?: boolean;
  swapCoin?: string; coinTapeSupported?: boolean; coinTape?: CoinTape; coinTapeAssembly?: TapeAssembly;
  source: MarketEventSource | null; hello: boolean; upstream: "ok" | "recovering" | "stale"; late?: boolean; unavailableLast: boolean;
  held: Topics; heldPriceCoins: ReadonlySet<string>; sent: (Topics & { seq: number; joins: boolean }) | null; settable: boolean; wideSets?: boolean; leaving: Map<string, Pool>; leavingPresale: LeavingPresale | null; presaleAwaiting: boolean;
};
type Wanted = { pools: string[]; priceCoins: Set<string>; presale?: string; discovery?: boolean; homeRank?: boolean; homeLanes?: readonly AppHomeColumn[]; tradeCues?: boolean; swapCoin?: string; expected: ExpectedDeployment | null };
/** What a refused `set` holds up: its swap tape, trade cues, every new pool, or everything. */
type SetWait = "cancelTapeRetry" | "cancelCueRetry" | "cancelJoinRetry" | "cancelRetry";
/** The socket: `open` once its hello arrived; `refused` while the tab waits out a refusal. */
type Socket = "connecting" | "open" | "reconnecting" | "paused" | "refused";

/** A stream with no hello by then is given up on (its socket counts as failed if it never spoke). */
export const HELLO_DEADLINE_MS = 10_000;
const LEGACY_HEARTBEAT_TIMEOUT_MS = 45_000;
/** A hidden tab keeps a stream that watches pools or prices this long, so a quick tab flip costs no reconnect or history read. */
export const HIDDEN_GRACE_MS = 15_000;
/**
 * With nothing wanted, the socket stays open this long, so the next page's screens reuse it with one `set`.
 * Then it closes, or, while hint clients read it, drops every topic with one `set` and stays.
 */
export const LINGER_MS = 5_000;
/** A `set` not answered by then reconnects, like a socket that stopped answering. */
export const SET_ANSWER_MS = 10_000;
/** Carried prices are checked at least this often: a timer alone does not count the time a computer slept. */
const PRICE_CHECK_MS = 5_000;
/** A refusal that names no wait is retried after this long. */
const SET_RETRY_MS = 5_000;
/** The relay takes this many `set`s a minute from one socket (`LIVE_SOCKET.setsPerMinute`): it refuses the next one, then closes. */
export const SETS_PER_MINUTE = 10;
export const SET_WINDOW_MS = 60_000;
/**
 * How long a page's own changes (its rows and their prices) wait after the last `set`, by the number of
 * `set`s in the last minute; the last entry stands for more. A page that opens in steps then sends a few `set`s, not
 * one per step, and the minute keeps a place for another page or coin (`changesPage`, `opensCoin`), which never waits here.
 */
const SHORT_GAP_MS = 1_000;
const SET_GAPS_MS: readonly number[] = [0, 0, SHORT_GAP_MS, SHORT_GAP_MS, SHORT_GAP_MS, SHORT_GAP_MS, 15_000];
/** A socket open this long resets the reconnect backoff. */
export const STABLE_MS = 20_000;
/** The reconnect backoff starts here and doubles up to `RECONNECT_MAX_MS`, with up to half again of jitter (capped). */
export const RECONNECT_MIN_MS = 500;
export const RECONNECT_MAX_MS = 30_000;
/**
 * An older relay sends `unavailable` for a pool and then closes the socket; reopening at once loops.
 * After that shape the tab waits this long (with jitter), doubling up to `OLD_RELAY_MAX_MS`.
 */
export const OLD_RELAY_WAIT_MS = 60_000;
export const OLD_RELAY_MAX_MS = 300_000;
/** Waits before each local re-fence of one pool in a row; the count resets once a fence holds `REFENCE_CALM_MS`. */
export const LOCAL_REFENCE_WAITS_MS: readonly number[] = [0, 5_000, 10_000, 30_000];
export const REFENCE_CALM_MS = 60_000;
/** The least live state first: a subscription's summary is its first pool state in this order. */
const SUMMARY_ORDER: readonly MarketStreamState[] = ["paused", "reconnecting", "connecting", "unavailable", "over_budget", "recovering", "stale", "live"];

/** A coin type in one spelling, or null when it is not one. */
export function coinKey(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    return normalizeStructTag(value);
  } catch {
    return null;
  }
}

function sameExpected(left: ExpectedDeployment | null, right: ExpectedDeployment | null): boolean {
  return left?.network === right?.network && left?.deployment === right?.deployment;
}

/** The live socket permits 48 upstream joins per minute. Leave room for a full
 * board even if the ticker opens first. Each indexed coin costs all its pools
 * plus one swap tape. Visible coins already consume part of that allowance. */
function addTickerCoins(prices: Set<string>, ticker: readonly string[], swapCoin?: string) {
  if (!ticker.length) return;
  const cost = (type: string) => {
    const coin = indexedPoolCoin(type);
    return coin ? coin.poolKeys.length + 1 : 0;
  };
  let remaining = 48 - MARKET_STREAM_BUDGET.maxPoolsPerClient;
  if (swapCoin) remaining--;
  for (const type of prices) remaining -= cost(type);
  for (const type of ticker) {
    if (prices.size >= MARKET_STREAM_BUDGET.maxPriceCoinsPerClient) break;
    if (prices.has(type)) continue;
    const joins = cost(type);
    if (joins > remaining) continue;
    prices.add(type);
    remaining -= joins;
  }
}

function nothingWanted(wanted: Wanted): boolean {
  return !wanted.pools.length && !wanted.priceCoins.size && !wanted.presale && !wanted.discovery && !wanted.homeRank && !wanted.homeLanes?.length && !wanted.swapCoin;
}

function wantedTopics(wanted: Wanted): Topics {
  return { pools: wanted.pools, priceCoins: [...wanted.priceCoins], presale: wanted.presale ?? null, discovery: wanted.discovery, homeRank: wanted.homeRank, homeLanes: wanted.homeLanes };
}

function topics(connection: Connection): Topics {
  // Keep the initial URL and older gateways within their original limits.
  const pools = [...connection.pools.keys()];
  const priceCoins = [...connection.priceCoins];
  if (!connection.wideSets) {
    pools.splice(MARKET_STREAM_BUDGET.maxPoolsPerClient);
    priceCoins.splice(MARKET_STREAM_BUDGET.maxPriceCoinsPerClient);
  }
  return { pools, priceCoins, presale: connection.presale ?? null, homeRank: connection.homeRank && connection.homeRankSupported, homeLanes: connection.homeLanesSupported ? connection.homeLanes : undefined, discovery: connection.discovery && connection.discoverySupported, tradeCues: connection.tradeCues && connection.tradeCuesSupported, swapCoin: connection.coinTapeSupported ? connection.swapCoin : undefined };
}

/** The pools the socket holds or was last asked for. */
function streamedPools(connection: Connection): Set<string> {
  return new Set([...connection.held.pools, ...connection.sent?.pools ?? []]);
}

function sameTopics(left: Topics, right: Topics): boolean {
  const same = (a: readonly string[], b: readonly string[]) => {
    const other = new Set(b);
    return a.length === b.length && a.every((item) => other.has(item));
  };
  return !!left.homeRank === !!right.homeRank && same(left.homeLanes ?? [], right.homeLanes ?? []) && !!left.discovery === !!right.discovery && !!left.tradeCues === !!right.tradeCues && left.presale === right.presale && left.swapCoin === right.swapCoin && same(left.pools, right.pools) && same(left.priceCoins, right.priceCoins);
}

/**
 * Whether another page's lanes, ranking, sale or coin are wanted: the trader changed tab or page. Its trade cues belong
 * to it too: they follow the lanes in a `set` of their own (`deferCues`), and no read stands in for them.
 */
function changesPage(wanted: Topics, held: Topics): boolean {
  const page = (topics: Topics) => [topics.homeLanes ?? [], !!topics.homeRank, !!topics.discovery, !!topics.tradeCues, topics.presale, topics.swapCoin];
  return JSON.stringify(page(wanted)) !== JSON.stringify(page(held));
}

const swapTape = (coin: string) => `coin_swaps:${coin}`;

/** What the relay streams for these topics: their pools, and each trade-cue coin's pools and swap tape. A new one costs a place in its minute. */
function upstreamTopics({ pools, priceCoins, tradeCues, swapCoin }: Topics): Set<string> {
  const topics = new Set(pools);
  for (const coin of tradeCues ? priceCoins : []) {
    const indexed = indexedPoolCoin(coin);
    if (indexed) for (const topic of [...indexed.poolKeys, swapTape(coin)]) topics.add(topic);
  }
  if (swapCoin) topics.add(swapTape(swapCoin));
  return topics;
}

/** What `wanted` costs the relay: the topics it does not stream yet, once it let go of what `wanted` leaves out. */
function newTopics(wanted: Topics, held: Topics): string[] {
  const [pools, coins] = [new Set(wanted.pools), new Set(held.priceCoins)];
  const kept = upstreamTopics({
    ...held,
    tradeCues: held.tradeCues && wanted.tradeCues,
    pools: held.pools.filter((pool) => pools.has(pool)),
    priceCoins: wanted.priceCoins.filter((coin) => coins.has(coin)),
    swapCoin: held.swapCoin === wanted.swapCoin ? held.swapCoin : undefined,
  });
  return [...upstreamTopics(wanted)].filter((topic) => !kept.has(topic));
}

/**
 * The part of `wanted` that costs the relay no new pool. Lanes, ranking, prices and everything the page
 * left are free, and so is what the relay streams already. Trade cues stop when a coin with its own
 * pools joins them, because its price matters more.
 */
function withoutJoins(wanted: Topics, held: Topics): Topics {
  const part = (tradeCues: boolean): Topics => {
    const asked = { ...wanted, tradeCues };
    const costly = new Set(newTopics(asked, held));
    return {
      ...asked,
      pools: wanted.pools.filter((pool) => !costly.has(pool)),
      swapCoin: wanted.swapCoin && costly.has(swapTape(wanted.swapCoin)) ? undefined : wanted.swapCoin,
    };
  };
  const withCues = part(!!wanted.tradeCues && !!held.tradeCues);
  return newTopics(withCues, held).length ? part(false) : withCues;
}

/** The `held` of a `set` answer, or null when it is not one. */
function readHeld(value: unknown): Topics | null {
  const strings = (list: unknown): list is string[] => Array.isArray(list) && list.every((item) => typeof item === "string");
  if (value === null || typeof value !== "object") return null;
  const { pools, price_coins: priceCoins, presale, discovery, home_rank: homeRank, home_lanes: homeLanes, trade_cues: tradeCues, swap_coin: swapCoin } = value as Record<string, unknown>;
  if (!strings(pools) || !strings(priceCoins) || (presale !== null && typeof presale !== "string")) return null;
  if (homeLanes !== undefined && !(strings(homeLanes) && homeLanes.every((lane) => APP_HOME_COLUMNS.includes(lane as AppHomeColumn)))) return null;
  const swap = displayPriceCoinSchema.optional().safeParse(swapCoin);
  if (!swap.success) return null;
  return { pools, priceCoins, presale, homeRank: homeRank === true, homeLanes: (homeLanes ?? []) as AppHomeColumn[], discovery: discovery === true, tradeCues: tradeCues === true, swapCoin: swap.data };
}

function assembleCoinTape(part: TapeSnapshotFrame, pending?: TapeAssembly): TapeAssembly | undefined {
  const prior = part.part === 0 ? undefined : pending;
  const throughCheckpoint = part.complete_checkpoint ?? part.checkpoint;
  if (throughCheckpoint < part.from_checkpoint || throughCheckpoint > part.checkpoint || part.part !== (prior?.nextPart ?? 0)) return;
  if (prior && (prior.checkpoint !== part.checkpoint || prior.throughCheckpoint !== throughCheckpoint || prior.fromCheckpoint !== part.from_checkpoint)) return;
  const swaps = [...prior?.swaps ?? [], ...part.swaps];
  if (swaps.length > COIN_SWAP_TAPE_LIMIT || (!part.last && !part.swaps.length)) return;
  if (swaps.some((swap, index) => {
    const checkpoint = cursorCheckpoint(swap.cursor);
    const last = swaps[index - 1];
    return swap.coin_type !== part.coin || checkpoint === null || checkpoint < part.from_checkpoint || checkpoint > part.checkpoint || (
      last !== undefined && compareEventCursors(last.cursor, swap.cursor) <= 0
    );
  })) return;
  return { checkpoint: part.checkpoint, throughCheckpoint, fromCheckpoint: part.from_checkpoint, nextPart: part.part + 1, swaps };
}

function fitsExpected(request: MarketStreamRequest, expected: ExpectedDeployment | null): boolean {
  return (!request.pools.length && request.expected === null) || sameExpected(request.expected, expected);
}

/** A round's state is whole at its checkpoint: no candle history, order or refetch depends on it. */
function round(frame: ChartFrame): void {
  if (frame.type === "opening_round") publishChartRound({ poolKey: frame.poolKey, openingRound: frame.openingRound, provenance: frame.provenance });
}

/** Runs one screen's listener: a listener that throws harms only itself, never the stream or other screens. */
function safely(run: () => void): void {
  try {
    run();
  } catch {
    // The screen keeps its own fallback (its polls); the stream and its other screens go on.
  }
}

/** A JSON object, or null for anything else. */
function readObject(data: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(data);
    return value !== null && typeof value === "object" ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** A `status` for the lanes: membership or market updates stopped (`stale`) or is current (`fresh`). False when it changes nothing. */
function lanesStatus(connection: Connection, state: unknown): boolean {
  if (state !== "stale" && state !== "fresh") return false;
  const stale = state === "stale";
  if (!!connection.lanesStale === stale) return false;
  connection.lanesStale = stale;
  return true;
}

/** A `status` without a pool: the relay's upstream. False when it changes nothing. */
function upstreamStatus(connection: Connection, state: unknown): boolean {
  switch (state) {
    case "recovering":
      connection.upstream = "recovering";
      return true;
    case "stale":
      if (connection.upstream === "ok") connection.upstream = "stale";
      return true;
    case "late":
      connection.late = true;
      return true;
    case "fresh":
      connection.upstream = "ok";
      connection.late = false;
      return true;
    default:
      return false;
  }
}

/**
 * Each chart's frame for `wire`, and the frame trades use; null for an opening round, which is published
 * here. Trades and lifecycles never read the migration; a candle is checked against each chart's. Throws on a bad frame.
 */
function parseFrames(wire: Record<string, unknown>, key: string, expected: ExpectedDeployment | null, charts: readonly Subscriber[], tradesOnly: boolean) {
  if (tradesOnly && wire.type !== "trade") return { frames: [], frame: undefined };
  if (wire.type === "opening_round") {
    const update = parseChartFrame(wire, key, expected, null);
    round(update);
    return { frames: charts.map((subscriber) => [subscriber, update] as const), frame: null };
  }
  // The relay forwards candle intervals no chart reads (`1s`): skipped, not a bad frame.
  if (wire.type === "candle_closed" && (wire.interval === "1s" || !CANDLE_INTERVALS.includes(wire.interval as NativeCandleInterval))) return { frames: [], frame: undefined };
  const shared = wire.type === "candle_closed" ? null : parseChartFrame(wire, key, expected, null);
  const frames = charts.map((subscriber) => [subscriber, shared ?? parseChartFrame(wire, key, expected, subscriber.request.migration!())] as const);
  return { frames, frame: shared ?? frames[0]?.[1] };
}

function parseRecoveredTape(wire: Record<string, unknown>, key: string, expected: ExpectedDeployment | null) {
  const provenance = parseInfraProvenance(wire.provenance);
  if (deploymentMismatch(provenance, expected) || provenance.checkpoint === null) throw new Error("Invalid tape source");
  const through = provenance.checkpoint;
  const { trades } = parsePoolTradesPage(key, { trades: wire.trades });
  return [...trades].reverse().map((trade) => {
    const checkpoint = cursorCheckpoint(trade.cursor);
    if (checkpoint === null || checkpoint > through) throw new Error("Invalid tape checkpoint");
    return { trade, checkpoint };
  });
}

function withinReplay(pool: Pool, cursor: string): boolean {
  return pool.replayThrough !== undefined && compareEventCursors(cursor, pool.replayThrough) <= 0;
}

function topicStates(connection: Connection, request: MarketStreamRequest, prices: ReadonlySet<string>): MarketStreamState[] {
  const states: MarketStreamState[] = [];
  if (request.presale) states.push(presaleTopicState(connection, request.presale));
  if ([...prices].some((coin) => !connection.heldPriceCoins.has(coin) || !connection.readyPrices.has(coin) || !connection.priceValues.confirmed(coin))) states.push("recovering");
  if (request.discovery) states.push(discoveryState(connection));
  if (request.swapCoin) states.push(coinTapeState(connection, request.swapCoin));
  if (request.homeRank) states.push(!connection.homeRankSupported ? "unavailable" : connection.rankSnapshot ? "live" : "recovering");
  if (request.homeLanes?.length) states.push(homeLanesState(connection, request.homeLanes));
  return states;
}

/** The lanes are live once each is whole on a socket that holds it; `stale` while the relay's upstream lags or membership or market updates stopped. */
function homeLanesState(connection: Connection, lanes: readonly AppHomeColumn[]): MarketStreamState {
  if (!connection.homeLanesSupported) return "unavailable";
  const upstream = connection.homeLaneUpstream ? "ok" : connection.upstream;
  if (upstream === "stale" || connection.lanesStale) return "stale";
  const held = new Set(connection.held.homeLanes ?? []);
  if (upstream !== "ok" || lanes.some((lane) => !held.has(lane) || !connection.laneStates.get(lane)?.view)) return "recovering";
  return "live";
}

function coinTapeState(connection: Connection, coin: string): MarketStreamState {
  if (coin !== connection.swapCoin) return "over_budget";
  if (!connection.coinTapeSupported) return "unavailable";
  if (connection.upstream === "stale") return "stale";
  if (connection.held.swapCoin !== coin || !connection.coinTape || connection.upstream !== "ok") return "recovering";
  return "live";
}

function presaleTopicState(connection: Connection, presale: string): MarketStreamState {
  if (connection.upstream === "stale") return "stale";
  if (connection.upstream !== "ok" || connection.presaleFence === null || connection.held.presale !== presale) return "recovering";
  return "live";
}

function discoveryState(connection: Connection): MarketStreamState {
  if (!connection.discoverySupported) return "unavailable";
  if (connection.upstream !== "ok") return connection.upstream;
  if (connection.discoveryPages.size !== 2 || [...connection.discoveryPages.values()].some(({ page }) => page.section.state === "unavailable")) return "recovering";
  return "live";
}

function marketTrade(frame: Extract<ChartFrame, { type: "trade" }>, pool: Pool, historical: boolean, unseen: boolean): MarketTrade {
  return { poolKey: frame.poolKey, checkpoint: frame.checkpoint, trade: frame.trade, summary: pool.summary, ...(historical ? { historical: true } : {}), ...(unseen ? { unseen: true } : {}) };
}

/** A frame with nothing to deliver still moves the pool's checkpoint on. */
function passed(pool: Pool, checkpoint: number | null): void {
  if (checkpoint === null) return;
  pool.seen = Math.max(pool.seen, checkpoint);
  pool.lastEvent = Math.max(pool.lastEvent, checkpoint);
}

/**
 * The fenced pool a frame is for, or null when the frame is dropped: a pool without a fence (not streamed
 * here, or re-fencing). A leaving pool only moves its checkpoint on, so a screen that brings it back reads
 * history through what it missed.
 */
function fencedPool(connection: Connection, key: string, checkpoint: number | null): Pool | null {
  const pool = connection.pools.get(key);
  if (pool) return pool.fence === null ? null : pool;
  const away = connection.leaving.get(key);
  if (away?.fence != null) passed(away, checkpoint);
  return null;
}

/** The checkpoint of a frame's cursor, or null when it names none. */
export function cursorCheckpoint(value: unknown): number | null {
  if (typeof value !== "string" || !EVENT_CURSOR.test(value)) return null;
  const checkpoint = Number(value.split(":")[0]);
  return Number.isSafeInteger(checkpoint) ? checkpoint : null;
}

/**
 * The pool's trade before this one never came: neither the fence's history nor an earlier frame has it. An
 * older reader does not name that trade.
 */
function missedTrade(pool: Pool, wire: Record<string, unknown>): boolean {
  const checkpoint = cursorCheckpoint(wire.previous);
  if (wire.type !== "trade" || checkpoint === null || checkpoint <= pool.covered) return false;
  return !pool.tradeCursor || compareEventCursors(wire.previous as string, pool.tradeCursor) > 0;
}

/** The pool's newest trade after this one, if it has no price. The fence spoke for its own newest trade, so a priced one replayed from before it does not change that. */
function latestUnpriced(pool: Pool, cursor: string, price: unknown): string | undefined {
  if (pool.fencePriceMissing && withinReplay(pool, cursor)) return pool.replayThrough;
  return price === null ? cursor : undefined;
}

/** What a fence from the stream says of the latest price, as of `newest`. */
function fencePrice(missing: boolean, newest: string): Pick<Pool, "unpriced" | "priced" | "fencePriceMissing"> {
  return { fencePriceMissing: missing, unpriced: missing ? newest : undefined, priced: missing ? undefined : newest };
}

/** What the pool's newest trade says of the latest price. */
function heardPrice(pool: Pool, cursor: string, price: unknown): void {
  pool.unpriced = latestUnpriced(pool, cursor, price);
  if (!pool.unpriced && (!pool.priced || compareEventCursors(pool.priced, cursor) < 0)) pool.priced = cursor;
}

function isPriceString(value: unknown): boolean {
  try {
    parsePriceString(value, "price");
    return true;
  } catch {
    return false;
  }
}

/** A new trade no screen gets, as its pool reads history instead, still says whether the latest price is known, as the reader of whole trades has it. */
function notePrice(pool: Pool, wire: Record<string, unknown>): void {
  const { cursor, kind, price = null } = (wire.trade ?? {}) as Record<string, unknown>;
  if (wire.type !== "trade" || cursorCheckpoint(cursor) === null) return;
  if (price !== null && !isPriceString(price)) return noteUnread(pool, wire);
  if (pool.tradeCursor && compareEventCursors(cursor as string, pool.tradeCursor) <= 0) return;
  pool.tradeCursor = cursor as string;
  if (kind !== "opening_round_fill") heardPrice(pool, cursor as string, price);
}

/** Advances the pool past `frame`; false when the stream already delivered it. */
function fresh(pool: Pool, frame: ChartFrame, summary: unknown): boolean {
  pool.seen = Math.max(pool.seen, frame.checkpoint);
  pool.lastEvent = Math.max(pool.lastEvent, frame.checkpoint);
  if (pool.cursor && compareEventCursors(frame.cursor, pool.cursor) <= 0) return false;
  pool.cursor = frame.cursor;
  if (frame.type !== "trade") return true;
  if (pool.tradeCursor && compareEventCursors(frame.trade.cursor, pool.tradeCursor) <= 0) return false;
  pool.tradeCursor = frame.trade.cursor;
  if (pool.hinted?.delete(frame.trade.cursor) && !pool.hinted.size && !pool.hintOverflow) clearTradeHints(pool);
  pool.summary = summary ?? null;
  if (frame.trade.kind !== "opening_round_fill") heardPrice(pool, frame.cursor, frame.trade.price);
  return true;
}

/** Screens that join, or come back, know of the trade itself, not only of its checkpoint, and need history through it. */
function noteMissing(pool: Pool, cursor: string): void {
  passed(pool, cursorCheckpoint(cursor));
  if (!pool.missing || compareEventCursors(pool.missing, cursor) < 0) pool.missing = cursor;
}

/** A trade's frame that cannot be read still names the trade. */
function noteUnread(pool: Pool, { type, trade }: Record<string, unknown>): void {
  const { cursor } = (trade ?? {}) as Record<string, unknown>;
  if (type === "trade" && cursorCheckpoint(cursor) !== null) noteMissing(pool, cursor as string);
}

function clearTradeHints(pool: Pool): void {
  pool.cancelHint?.();
  pool.cancelHint = undefined;
  pool.hintOverflow = undefined;
  pool.hinted?.clear();
}

function emptyPool(coin: string | null, awaiting = false): Pool {
  return { fenceNo: 0, fence: null, covered: 0, seen: 0, lastEvent: 0, cursor: null, tradeCursor: null, summary: null, coin, relay: "waiting", awaiting, refences: 0, cancelRefence: null, cancelCalm: null };
}

/** Voids the pool's fence; the next `status: live` (or a new connection) fences it again. */
function unfence(pool: Pool, relay: Pool["relay"]): void {
  clearTradeHints(pool);
  pool.cancelRefence?.();
  pool.cancelCalm?.();
  Object.assign(pool, { cancelRefence: null, cancelCalm: null, fence: null, covered: 0, seen: 0, lastEvent: 0, cursor: null, tradeCursor: null, stats: undefined, devHealth: undefined, replayThrough: undefined, replaying: undefined, tapeResumed: undefined, missing: undefined, priced: undefined, relay });
}

/**
 * One bounded market stream per tab: up to a full grid of pools, shared by every screen that watches them.
 * The tab keeps one socket: a page that changes what it watches sends one `set` with the whole wanted
 * set (one in flight at a time). `LINGER_MS` after nothing is wanted, the socket closes, or, while
 * hint clients read its hints, it streams no topics and stays, so they never need a socket of their own.
 * Each pool has its own state: one pool's fault (unknown, re-fencing, a bad frame) never ends the
 * socket or another pool's stream. Only a missing hello, heartbeat or `set` answer, a socket close,
 * or the relay's `resync` reconnects, with a 500 ms to 30 s backoff.
 */
export class MarketStreamHub {
  private readonly deps: MarketStreamDependencies;
  private readonly now: () => number;
  /** Newest first. */
  private readonly subscribers: Subscriber[] = [];
  private readonly active = new Set<Subscriber>();
  private readonly observers = new Set<Observer>();
  private fenceCount = 0;
  private connection: Connection | null = null;
  private hints: ReturnType<typeof beginMarketHints> | null = null;
  private attempts = 0;
  /** Old-relay closes in a row (see `OLD_RELAY_WAIT_MS`). */
  private oldRelayWaits = 0;
  private socket: Socket = "connecting";
  private reconciling = false;
  private cancelHeartbeat: (() => void) | null = null;
  private cancelHello: (() => void) | null = null;
  /** A pending reconnect: the backoff, or the end of a refusal. */
  private cancelReconnect: (() => void) | null = null;
  private cancelHidden: (() => void) | null = null;
  /** Coins whose trades a hidden tab still needs, and who hears them there (`keepWhileHidden`). */
  private readonly kept = new Map<string, Set<{ trade: CoinTradeListener["trade"] }>>();
  /** The tab was hidden past its grace while a coin was kept. Showing it starts a fresh socket, as after a pause. */
  private narrowed = false;
  private cancelStable: (() => void) | null = null;
  private stopVisibility: (() => void) | null = null;
  private stopConnectivity: (() => void) | null = null;
  /** The deadline of the `set` in flight (`SET_ANSWER_MS`). */
  private cancelAnswer: (() => void) | null = null;
  /** The coin whose swap tape the relay refused, while `cancelTapeRetry` waits. */
  private refusedTape: string | undefined;
  /** The wait a refused `set` named: before one with that tape, one that adds trade cues, one that adds a pool, or the next one. */
  private cancelTapeRetry: (() => void) | null = null;
  private cancelCueRetry: (() => void) | null = null;
  private cancelJoinRetry: (() => void) | null = null;
  private cancelRetry: (() => void) | null = null;
  /** When the relay answered this socket's `set`s of the last minute, and the wait for a free place among them. */
  private setTimes: number[] = [];
  private cancelSetSlot: (() => void) | null = null;
  /** That wait is long enough for the screens of a pool in it to poll. */
  private longSetWait = false;
  /** The close once nothing is wanted (`LINGER_MS`). */
  private cancelLinger: (() => void) | null = null;
  /** When a socket of this tab last gave a sign of life. */
  private heardAt?: number;
  /** The next check of the prices carried from a lost socket. */
  private cancelPriceCheck: (() => void) | null = null;
  private seq = 0;

  constructor(deps: MarketStreamDependencies) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  subscribe(request: MarketStreamRequest): MarketStreamSubscription {
    const { pools, priceCoins = [], presale, swapCoin } = request;
    if (swapCoin !== undefined && request.expected !== null) {
      throw new Error("The shared coin tape does not support a custom deployment.");
    }
    if ((!pools.length && !priceCoins.length && presale === undefined && swapCoin === undefined && request.discovery !== true && request.homeRank !== true && !request.homeLanes?.length) ||
      (request.homeLanes !== undefined && (new Set(request.homeLanes).size !== request.homeLanes.length || request.homeLanes.some((lane) => !APP_HOME_COLUMNS.includes(lane)))) ||
      (presale !== undefined && !SUI_OBJECT_ID_PATTERN.test(presale)) ||
      (swapCoin !== undefined && !displayPriceCoinSchema.safeParse(swapCoin).success) ||
      pools.length > MARKET_STREAM_BUDGET.maxSetPools || new Set(pools).size !== pools.length || pools.some((pool) => !POOL_KEY.test(pool)) ||
      priceCoins.length > MARKET_STREAM_BUDGET.maxSetPriceCoins || new Set(priceCoins).size !== priceCoins.length ||
      priceCoins.some((coin) => !displayPriceCoinSchema.safeParse(coin).success)) {
      throw new Error("Invalid subscription to market pools or coin prices.");
    }
    const subscriber: Subscriber = { request, pools: new Set(request.pools), priceCoins: new Set(request.priceCoins), state: null, poolStates: new Map(), pending: this.connection !== null };
    this.subscribers.unshift(subscriber);
    this.active.add(subscriber);
    this.stopVisibility ??= this.deps.onVisibilityChange(() => this.visibility());
    this.stopConnectivity ??= this.deps.connectivity?.subscribe(() => this.connectivityChanged()) ?? null;
    if (this.connection) {
      this.queueReconcile();
      // A later subscriber to a live pool starts from what the stream already delivered.
      this.deps.defer(() => this.replay(subscriber));
    } else this.reconcile();
    return {
      state: (pool) => this.active.has(subscriber) && subscriber.pools.has(pool) ? this.poolState(subscriber, pool) : "over_budget",
      ready: (pool) => this.active.has(subscriber) && subscriber.pools.has(pool) && this.poolState(subscriber, pool) === "live",
      stop: () => {
        if (!this.active.delete(subscriber)) return;
        this.subscribers.splice(this.subscribers.indexOf(subscriber), 1);
        this.queueReconcile();
      },
    };
  }

  /**
   * Keeps this coin's pools streaming while the tab is hidden, and nothing else: its trades can sound in another
   * tab. Past the hidden grace they go to `trade` alone, as every screen and observer is paused. It asks for no
   * pool of its own, and without it a hidden tab pauses as before.
   */
  keepWhileHidden(coinType: string, trade: CoinTradeListener["trade"]): () => void {
    const coin = coinKey(coinType);
    if (!coin) return () => {};
    const keeper = { trade };
    const keepers = this.kept.get(coin) ?? new Set();
    this.kept.set(coin, keepers.add(keeper));
    this.keptChanged();
    return () => {
      if (!keepers.delete(keeper)) return;
      if (!keepers.size) this.kept.delete(coin);
      this.keptChanged();
    };
  }

  private keptChanged(): void {
    // In view, or in the grace after it, every screen streams anyway.
    if (this.deps.visible() || this.cancelHidden) return;
    if (!this.awake()) return this.pause();
    if (this.narrowed) this.queueReconcile();
    else this.resume();
  }

  /** Whether the tab may hold a socket: it is in view, or a coin's sound keeps it. */
  private awake(): boolean {
    return this.deps.visible() || this.kept.size > 0;
  }

  /** Every screen pauses, and the socket goes on with the kept coins' pools for their observers alone. */
  private narrow(): void {
    this.narrowed = true;
    this.reconcile();
  }

  /** The tab is shown again. No screen saw what arrived meanwhile: they all catch up from a new fence. */
  private widen(): void {
    // Prices the narrowed socket had not let go of yet are carried first, so they get the same grace.
    this.connection?.priceValues.carry(this.now());
    this.connection?.priceValues.shown(this.now());
    this.pause();
    this.narrowed = false;
    this.reconcile();
  }

  private keptTopics(): Wanted {
    const keeping = this.subscribers.filter(({ request }) => request.pools.length > 0 && this.kept.has(coinKey(request.coin) ?? ""));
    const expected = keeping[0]?.request.expected ?? null;
    const pools = new Set(keeping.flatMap(({ request }) => fitsExpected(request, expected) ? request.pools : []));
    return { pools: [...pools].slice(0, MARKET_STREAM_BUDGET.maxPoolsPerClient), priceCoins: new Set(), expected };
  }

  /** Follows `coinType`'s trades on whatever the tab already streams; it never opens or widens a stream. */
  observe(coinType: string, listener: CoinTradeListener): () => void {
    const coin = coinKey(coinType);
    // A malformed coin type never streams: its screens stay on their polls.
    if (!coin) return () => {};
    const observer: Observer = { coin, listener, seen: null, heard: new Map() };
    this.observers.add(observer);
    this.observed();
    return () => {
      this.observers.delete(observer);
    };
  }

  /** A hint supplies no trade data. Give the ordered stream time to deliver the matching fill.
   * If it never does, the existing per-pool recovery tells charts, activity and the curve to catch up. */
  checkTradeHint(coin: string, venue: string | undefined, cursor: string): void {
    const connection = this.connection;
    const at = cursorCheckpoint(cursor);
    const target = coinKey(coin);
    if (!connection?.source || at === null || !target || !this.deps.visible()) return;
    // Older relays omit the venue. Only infer it when the coin has one unambiguous pool.
    const matches = [...connection.pools].filter(([key, pool]) =>
      pool.coin === target && (venue === undefined || key.startsWith(venue + ":")));
    if (matches.length !== 1) return;
    const [key, pool] = matches[0]!;
    if (pool.fence === null || at <= pool.fence) return;
    if (pool.cancelRefence) {
      noteMissing(pool, cursor);
      return this.tellMissing(key, pool);
    }
    if (pool.tradeCursor && compareEventCursors(cursor, pool.tradeCursor) <= 0) return;
    const pending = pool.hinted ??= new Set();
    if (pending.has(cursor)) return;
    if (pending.size < 64) pending.add(cursor);
    else if (!pool.hintOverflow || compareEventCursors(pool.hintOverflow, cursor) < 0) pool.hintOverflow = cursor;
    if (pool.cancelHint) return;
    pool.cancelHint = this.deps.schedule(() => {
      pool.cancelHint = undefined;
      if (this.deps.visible()) this.repairHints(connection, key, pool);
    }, 750);
  }

  /** The pool's screens hear now of trades that were announced and never came, or that have no price and came while screens get no frames. */
  private tellMissing(key: string, pool: Pool): void {
    for (const cursor of [...pool.hinted ?? [], pool.hintOverflow]) if (cursor) noteMissing(pool, cursor);
    clearTradeHints(pool);
    const { missing, unpriced } = pool;
    const newest = missing && unpriced ? compareEventCursors(missing, unpriced) < 0 ? unpriced : missing : missing ?? unpriced;
    if (!newest) return;
    for (const { pools, request } of [...this.subscribers]) if (pools.has(key)) safely(() => request.listener.announced?.(key, newest));
  }

  private repairHints(connection: Connection, key: string, pool: Pool): void {
    if ((!pool.hinted?.size && !pool.hintOverflow) || this.connection !== connection || connection.pools.get(key) !== pool ||
      pool.fence === null || !this.subscribers.some(subscriber => subscriber.pools.has(key) && this.serves(subscriber, key))) return;
    this.refenceLocally(connection, key, pool, null);
  }

  /** The latest pool summary a trade frame carried on this connection, unvalidated. */
  summary(poolKey: string): unknown {
    return this.connection?.pools.get(poolKey)?.summary ?? null;
  }

  private queueReconcile(): void {
    if (this.reconciling) return;
    this.reconciling = true;
    this.deps.defer(() => {
      this.reconciling = false;
      this.reconcile();
    });
  }

  /** A full visible list can grow the budget. Unrelated small subscribers keep sharing the normal one. */
  private poolLimit(expected: ExpectedDeployment | null): number {
    if (!this.connection?.wideSets) return MARKET_STREAM_BUDGET.maxPoolsPerClient;
    return Math.max(MARKET_STREAM_BUDGET.maxPoolsPerClient,
      ...this.subscribers.map(({ request }) => fitsExpected(request, expected) ? request.pools.length : 0));
  }

  /**
   * Newest subscribers first, pool by pool while they fit one stream: a request over the budget gets
   * the part that fits, and the rest is `over_budget` until a slot frees.
   */
  private wanted(): Wanted {
    return this.narrowed ? this.keptTopics() : this.screenTopics();
  }

  private screenTopics(): Wanted {
    const pools = new Set<string>();
    const priceCoins = new Set<string>();
    const presale = this.subscribers.find(({ request }) => request.presale !== undefined)?.request.presale;
    const expected = this.subscribers.find(({ request }) => request.pools.length > 0 || request.expected !== null)?.request.expected ?? null;
    const priceLimit = this.connection?.wideSets ? MARKET_STREAM_BUDGET.maxSetPriceCoins : MARKET_STREAM_BUDGET.maxPriceCoinsPerClient;
    const poolLimit = this.poolLimit(expected);
    const coins: string[] = [];
    const ticker: string[] = [];
    for (const { request } of this.subscribers) {
      if (!fitsExpected(request, expected)) continue;
      for (const pool of request.pools) if (pools.size < poolLimit) pools.add(pool);
      // Trade-only listeners can use spare slots, never displace a displayed price.
      const target = request.listener.tradeCue && !request.listener.prices ? ticker : coins;
      target.push(...request.priceCoins ?? []);
    }
    // Create's quote coins first: a page's dollar rate rides one, so a long price list never pushes it out.
    const quotes = coins.filter((coin) => createQuoteTypes().has(coin));
    for (const coin of [...quotes, ...coins]) if (priceCoins.size < priceLimit) priceCoins.add(coin);
    const discovery = this.subscribers.some(({ request }) => request.discovery && fitsExpected(request, expected));
    const homeRank = this.subscribers.some(({ request }) => request.homeRank && fitsExpected(request, expected));
    const laneSet = new Set(this.subscribers.flatMap(({ request }) => fitsExpected(request, expected) ? request.homeLanes ?? [] : []));
    const homeLanes = APP_HOME_COLUMNS.filter((lane) => laneSet.has(lane));
    const tradeCues = this.subscribers.some(({ request }) => request.priceCoins?.length && request.listener.tradeCue && fitsExpected(request, expected));
    const swapCoin = this.subscribers.find(({ request }) => request.swapCoin && fitsExpected(request, expected))?.request.swapCoin;
    addTickerCoins(priceCoins, ticker, swapCoin);
    return { pools: [...pools], priceCoins, presale, discovery, homeRank, homeLanes, tradeCues, swapCoin, expected };
  }

  /** Each pool's coin, as its subscribers name it. */
  private nameCoins(connection: Connection): void {
    for (const { request } of this.subscribers) {
      const coin = coinKey(request.coin);
      const pools = coin ? request.pools.map((key) => connection.pools.get(key)) : [];
      for (const pool of pools) if (pool) pool.coin = coin;
    }
  }

  /** Whether this connection streams `pool` for the subscriber. */
  private serves(subscriber: Subscriber, pool: string): boolean {
    const connection = this.connection;
    return !this.narrowed && connection !== null && connection.pools.has(pool) && fitsExpected(subscriber.request, connection.expected);
  }

  private reconcile(): void {
    const wanted = this.wanted();
    if (this.idle(wanted)) return this.linger();
    this.cancelLinger?.();
    this.cancelLinger = null;
    if (nothingWanted(wanted)) return this.pause();
    const current = this.connection;
    if (current && (!current.hello || current.settable) && !this.conflicts(current, wanted)) this.change(current, wanted);
    else if (!current || !sameExpected(current.expected, wanted.expected) || !sameTopics(topics(current), wantedTopics(wanted))) this.redial(wanted);
    this.nameCoins(this.connection!);
    this.publish();
    if (this.narrowed) this.resume();
  }

  /** Nothing is wanted, and no screen waits for the hidden tab to be shown again. */
  private idle(wanted: Wanted): boolean {
    return nothingWanted(wanted) && !(this.narrowed && this.subscribers.length > 0);
  }

  /**
   * Nothing is wanted: the socket stays for the next page's screens, then closes. While hint clients read it
   * (an open sale page), it sends one `set` with no topics instead and stays, until the last one leaves.
   */
  private linger(): void {
    if (!this.connection) return this.close();
    // Release the page's trade topics as soon as it leaves, even while the socket lingers.
    if (this.connection.tradeCues || this.connection.homeRank || this.connection.homeLanes?.length || this.connection.swapCoin) this.empty(this.connection);
    this.cancelLinger ??= this.deps.schedule(() => {
      this.cancelLinger = null;
      const connection = this.connection!;
      if (!this.idle(this.wanted())) return;
      if (!hasHintDemand()) return this.close();
      // A relay without `set` cannot drop the topics: its hint clients fall back to their own socket.
      if (connection.hello && !connection.settable && !sameTopics(connection.held, NO_TOPICS)) return this.close();
      this.empty(connection);
      this.publish();
    }, LINGER_MS);
  }

  /** Drops every topic, by one `set` on an open socket. The deployment stays: streamed pools wait in `leaving` for the answer. */
  private empty(connection: Connection): void {
    this.change(connection, { ...this.wanted(), expected: connection.expected });
  }

  /** A socket with no topics closes a linger after the tab stops requesting hints. */
  private hintDemandEnded(): void {
    if (!this.connection || !this.idle(this.wanted())) return;
    this.cancelLinger?.();
    this.cancelLinger = null;
    this.linger();
  }

  /**
   * A pool the socket streams (or will) was fenced against another deployment: it gets no new fence by
   * `set` (kept pools are untouched), so the tab opens a new socket. That is any streamed pool when the
   * deployment changes now, and a streamed pool the hub no longer tracks, which an earlier change dropped.
   * Discover also needs a new socket if a cached page fails the new deployment check:
   * the relay only sends unchanged pages when the client first joins.
   */
  private conflicts(connection: Connection, wanted: Wanted): boolean {
    const streamed = streamedPools(connection);
    if (!sameExpected(connection.expected, wanted.expected)) {
      const discoveryMismatch = [...connection.discoveryPages.values()].some(({ page }) =>
        page.section.provenance !== undefined && deploymentMismatch(page.section.provenance, wanted.expected) !== null);
      return discoveryMismatch || wanted.pools.some((pool) => streamed.has(pool));
    }
    return wanted.pools.some((pool) => streamed.has(pool) && !connection.pools.has(pool) && !connection.leaving.has(pool));
  }

  /** A new socket for `wanted`; the old one, if any, is closed first. */
  private redial(wanted: Wanted): void {
    const current = this.connection;
    const refused = this.socket === "refused" && this.cancelReconnect !== null;
    this.drop();
    this.connection = {
      pools: new Map(wanted.pools.map((pool) => [pool, emptyPool(current?.pools.get(pool)?.coin ?? null)])), priceCoins: wanted.priceCoins, readyPrices: new Set(), priceValues: current?.priceValues ?? new StreamPrices(), presale: wanted.presale,
      discovery: wanted.discovery, discoveryPages: new Map(), homeRank: wanted.homeRank, homeLanes: wanted.homeLanes, laneStates: new Map(), tradeCues: wanted.tradeCues, swapCoin: wanted.swapCoin,
      presaleFence: null, presaleSeen: 0, expected: wanted.expected, source: null, hello: false, upstream: "ok", unavailableLast: false,
      held: NO_TOPICS, heldPriceCoins: new Set(), sent: null, settable: false, leaving: new Map(), leavingPresale: null, presaleAwaiting: false,
    };
    this.attempts = 0;
    // While a refusal lasts the source answers `refused` at once.
    const connects = this.deps.visible() || this.narrowed;
    this.socket = refused || connects ? "connecting" : "paused";
    this.nameCoins(this.connection);
    // The new socket needs a new hint handshake. The new carrier replaces the old in one step, so hint
    // clients keep waiting for it (even while hidden) rather than open their own socket.
    this.hints = beginMarketHints(() => this.hintDemandEnded());
    if (connects) return this.connect();
    this.pause();
    this.resume();
  }

  /**
   * Changes what the tab wants on the same socket: kept pools keep their fences, added ones wait for the
   * `set` answer and their fence, and removed ones the socket still streams wait in `leaving`, so a screen
   * that comes back before the relay drops them needs no new fence.
   */
  private change(connection: Connection, wanted: Wanted): void {
    const restored = this.changePools(connection, wanted.pools);
    if (!sameExpected(connection.expected, wanted.expected)) {
      connection.expected = wanted.expected;
      // Fenced against the old deployment: never brought back (`conflicts` redials for one the socket still streams).
      for (const pool of connection.leaving.values()) unfence(pool, "waiting");
      connection.leaving.clear();
    }
    connection.priceCoins = wanted.priceCoins;
    connection.homeRank = wanted.homeRank;
    connection.homeLanes = wanted.homeLanes;
    connection.discovery = wanted.discovery;
    connection.tradeCues = wanted.tradeCues;
    this.changeCoinTapeDemand(connection, wanted.swapCoin);
    if (!connection.discovery && !connection.held.discovery && !connection.sent?.discovery) connection.discoveryPages.clear();
    const presaleBack = this.changePresale(connection, wanted.presale);
    this.sync();
    // Screens already watching a pool that comes back (a freed budget slot) read from its fence again; new screens get their replay.
    if (!restored.length && !presaleBack) return;
    for (const subscriber of [...this.subscribers]) if (!subscriber.pending) this.replay(subscriber, { pools: restored, presale: presaleBack });
  }

  private changeCoinTapeDemand(connection: Connection, coin: string | undefined): void {
    if (connection.swapCoin === coin) return;
    connection.swapCoin = coin;
    if (coin && coin === connection.held.swapCoin && connection.coinTape) {
      this.notifyCoinTape(connection, coin, connection.coinTape, null);
    }
  }

  /** Rebuilds the pools in wanted order; returns the ones back from `leaving` with their fence. */
  private changePools(connection: Connection, wanted: readonly string[]): string[] {
    const streamed = connection.source === null ? new Set<string>() : streamedPools(connection);
    const pools = new Map<string, Pool>();
    const restored: string[] = [];
    for (const key of wanted) {
      const pool = connection.pools.get(key) ?? connection.leaving.get(key);
      if (pool && connection.leaving.delete(key) && pool.fence !== null) restored.push(key);
      pools.set(key, pool ?? emptyPool(null, true));
    }
    for (const [key, pool] of connection.pools) {
      if (pools.has(key)) continue;
      if (streamed.has(key)) connection.leaving.set(key, pool);
      else unfence(pool, "waiting");
    }
    connection.pools = pools;
    return restored;
  }

  /** True when the presale comes back from `leavingPresale` with its fence. */
  private changePresale(connection: Connection, presale: string | undefined): boolean {
    if (presale === connection.presale) return false;
    const old = connection.presale;
    const away = connection.leavingPresale;
    const back = away?.id === presale ? away : null;
    const socketHas = (id: string) => connection.source !== null && (connection.held.presale === id || connection.sent?.presale === id);
    if (old && socketHas(old)) connection.leavingPresale = { id: old, fence: connection.presaleFence, seen: connection.presaleSeen };
    else if (away && away !== back && socketHas(away.id)) connection.leavingPresale = away;
    else connection.leavingPresale = null;
    connection.presale = presale;
    connection.presaleFence = back?.fence ?? null;
    connection.presaleSeen = back?.seen ?? 0;
    // One brought back from a `set` still unanswered waits for that answer, like a new one.
    connection.presaleAwaiting = presale !== undefined && connection.held.presale !== presale;
    return back?.fence != null;
  }

  /**
   * Sends what the tab wants when the socket holds something else: one `set` in flight, none before a
   * hello that takes `set`, none while a refusal's wait lasts. No answer by `SET_ANSWER_MS` reconnects.
   * While the relay takes no new pools, what costs none still goes out, so a tab that changes boards
   * keeps live lanes and prices. The pools held back join once the wait ends.
   */
  private sync(): void {
    const connection = this.connection;
    const source = connection?.source;
    if (!connection || !source || !connection.settable || connection.sent || this.cancelRetry) return;
    // A set's additions are all-or-nothing. Join Home first so an optional
    // trade-cue subscription cannot hold the lanes behind a pool churn limit.
    const joins = !this.cancelJoinRetry;
    const asked = this.askedTopics(connection);
    const wanted = joins ? asked : withoutJoins(asked, connection.held);
    // A stale publisher needs the same budget for visible fallback rows.
    // Keep already admitted cues since dropping and rejoining costs more.
    const next = this.deferCues(connection, wanted) ? { ...wanted, tradeCues: false } : wanted;
    if (sameTopics(next, connection.held) || !this.hasSetSlot(connection, changesPage(next, connection.held) || this.opensCoin(next, connection.held))) return;
    const seq = ++this.seq;
    if (!source.send(JSON.stringify({
      op: "set", seq, pools: next.pools, price_coins: next.priceCoins, presale: next.presale,
      ...(connection.homeRankSupported ? { home_rank: !!next.homeRank } : {}),
      ...(connection.homeLanesSupported ? { home_lanes: next.homeLanes ?? [] } : {}),
      ...laneFlags(connection, next),
      ...(connection.discoverySupported ? { discovery: !!next.discovery } : {}),
      ...(connection.tradeCuesSupported ? { trade_cues: !!next.tradeCues } : {}),
      ...(connection.coinTapeSupported ? { swap_coin: next.swapCoin ?? null } : {}),
    }))) return this.reconnect();
    connection.sent = { ...next, seq, joins };
    this.cancelAnswer = this.deps.schedule(() => {
      this.cancelAnswer = null;
      if (this.connection === connection && connection.source === source) this.reconnect(true);
    }, SET_ANSWER_MS);
  }

  /** What the tab wants, less a swap tape the relay refused: another coin's tape does not wait for that one. */
  private askedTopics(connection: Connection): Topics {
    const asked = topics(connection);
    return this.cancelTapeRetry && asked.swapCoin === this.refusedTape ? { ...asked, swapCoin: undefined } : asked;
  }

  /** Whether a screen of one coin (its chart, its header) waits for a pool the socket does not stream: the trader opened that coin. */
  private opensCoin(wanted: Topics, held: Topics): boolean {
    const streamed = new Set(held.pools);
    const added = new Set(wanted.pools.filter((pool) => !streamed.has(pool)));
    return this.subscribers.some(({ request }) => request.coin !== undefined && request.pools.some((pool) => added.has(pool)));
  }

  /** Whether a `set` may go now, by the relay's minute and the page's own gaps. If not, the tab's latest wish goes out once one may. */
  private hasSetSlot(connection: Connection, opened: boolean): boolean {
    this.cancelSetSlot?.();
    this.cancelSetSlot = null;
    const now = this.now();
    // A clock that went back must not free a place early.
    this.setTimes = this.setTimes.map((at) => Math.min(at, now)).filter((at) => now - at < SET_WINDOW_MS);
    const used = this.setTimes.length;
    const gap = opened || !used ? 0 : this.setTimes.at(-1)! + SET_GAPS_MS[Math.min(used, SET_GAPS_MS.length - 1)]! - now;
    const wait = Math.max(gap, used < SETS_PER_MINUTE ? 0 : this.setTimes[0]! + SET_WINDOW_MS - now);
    this.longSetWait = wait > SHORT_GAP_MS;
    if (wait <= 0) return true;
    this.cancelSetSlot = this.deps.schedule(() => {
      this.cancelSetSlot = null;
      if (this.connection === connection) this.sync();
    }, wait);
    return false;
  }

  /** Trade cues are optional: they wait for the lanes, and for new pools, which would be refused with them. */
  private deferCues(connection: Connection, wanted: Topics): boolean {
    if (!wanted.tradeCues || connection.held.tradeCues) return false;
    const joins = newTopics({ ...wanted, tradeCues: false }, connection.held).length;
    if (this.cancelCueRetry || (joins && newTopics(wanted, connection.held).length > joins)) return true;
    return !!wanted.homeLanes?.length && homeLanesState(connection, wanted.homeLanes) !== "live";
  }

  private retrySet(connection: Connection, retryMs: number, key: SetWait) {
    this[key]?.();
    this[key] = this.deps.schedule(() => {
      this[key] = null;
      if (this.connection === connection) this.sync();
    }, Math.round(retryMs * (1 + this.deps.random() / 2)));
  }

  /**
   * The answer to the `set` in flight. `held` is what the socket now streams: on a refusal, the removals
   * applied and the additions did not. A refused added pool is `unavailable` (its screens poll) until the
   * retry after `retryMs`.
   */
  private answered(connection: Connection, sent: Topics & { joins: boolean }, held: Topics, retryMs: number | null, reason: unknown): void {
    this.cancelAnswer?.();
    this.cancelAnswer = null;
    connection.sent = null;
    // Counted when the answer is here, so never before the relay counted it. A `rate` refusal is not counted there.
    if (reason !== "rate") this.setTimes.push(this.now());
    if (connection.held.swapCoin !== held.swapCoin) this.clearCoinTape(connection);
    connection.held = held;
    connection.heldPriceCoins = new Set(held.priceCoins);
    if (!held.homeRank) connection.rankSnapshot = undefined;
    // A lane the socket stops holding is sent whole again when it is next added.
    for (const lane of connection.laneStates.keys()) if (!held.homeLanes?.includes(lane)) connection.laneStates.delete(lane);
    for (const coin of connection.readyPrices) if (!connection.heldPriceCoins.has(coin)) connection.readyPrices.delete(coin);
    connection.priceValues.carry(this.now(), connection.heldPriceCoins);
    this.checkPrices();
    if (!held.discovery) connection.discoveryPages.clear();
    this.heldPools(connection, sent, held);
    this.heldPresale(connection, held);
    if (retryMs !== null) {
      const part = this.refusedPart(sent, held, reason);
      if (part === "cancelTapeRetry") this.refusedTape = sent.swapCoin;
      this.retrySet(connection, retryMs, part);
    }
    this.sync();
    this.publish();
  }

  /**
   * What waits after a refusal. A coin the relay does not list yet (`coin`) holds up its own swap tape alone:
   * the rest of that `set` streams. Too many new pools (`churn`) holds up only what adds one: the trade cues
   * alone, or every new pool. Any other reason stops all, and so does one for a `set` that added none or had no tape.
   */
  private refusedPart(sent: Topics & { joins: boolean }, held: Topics, reason: unknown): SetWait {
    if (reason === "coin" && sent.swapCoin) return "cancelTapeRetry";
    if (reason !== "churn" || !sent.joins) return "cancelRetry";
    return sent.tradeCues && sameTopics({ ...sent, tradeCues: false }, held) ? "cancelCueRetry" : "cancelJoinRetry";
  }

  /** After an answer: added pools wait for their fence, refused ones wait for the next `set`, dropped leaving ones go. */
  private heldPools(connection: Connection, sent: Topics, held: Topics): void {
    const kept = new Set(held.pools);
    const asked = new Set(sent.pools);
    for (const [key, pool] of connection.pools) {
      if (kept.has(key)) {
        // Added: its fence follows the answer.
        if (pool.awaiting) Object.assign(pool, { awaiting: false, relay: "waiting" });
        continue;
      }
      // Brought back from `leaving` after this `set` removed it: the next one adds it again.
      if (!pool.awaiting) unfence(pool, "waiting");
      pool.awaiting = true;
      if (asked.has(key)) pool.relay = "unavailable";
    }
    for (const [key, pool] of connection.leaving) {
      // Removed while its own `set` was in flight: the socket streams it now, so it hears its fence.
      if (kept.has(key)) pool.awaiting = false;
      else {
        unfence(pool, "waiting");
        connection.leaving.delete(key);
      }
    }
  }

  /** After an answer: the presale is streamed, or waits for the next `set` with its state cleared. */
  private heldPresale(connection: Connection, held: Topics): void {
    if (connection.leavingPresale && connection.leavingPresale.id !== held.presale) connection.leavingPresale = null;
    const presale = connection.presale ?? null;
    if (presale !== null && held.presale === presale) connection.presaleAwaiting = false;
    else if (presale !== null && !connection.presaleAwaiting) {
      connection.presaleAwaiting = true;
      connection.presaleSeen = 0;
      this.presaleState(connection, null);
    }
  }

  /** Tells a subscriber the stream's progress so far; `only`: just these pools and the presale if true. */
  private replay(subscriber: Subscriber, only?: Readonly<{ pools: readonly string[]; presale: boolean }>): void {
    const connection = this.connection;
    if (!this.active.has(subscriber)) return;
    if (!only) this.replaySubscriberLists(subscriber, connection);
    if (!connection?.source || !this.active.has(subscriber) || this.connection !== connection) return;
    const { request } = subscriber;
    if (request.presale && request.presale === connection.presale && connection.upstream === "ok" && connection.presaleFence !== null && (!only || only.presale))
      safely(() => request.listener.presaleReady?.(Math.max(connection.presaleFence!, connection.presaleSeen)));
    for (const key of only?.pools ?? request.pools) {
      if (!subscriber.pools.has(key)) continue;
      const pool = connection.pools.get(key);
      if (!pool || pool.fence === null || !this.serves(subscriber, key) || !this.active.has(subscriber)) continue;
      this.notifyFence(subscriber, key, pool);
      if (pool.stats) safely(() => request.listener.stats?.(pool.stats!));
    }
    if (!only && (subscriber.priceCoins.size || request.swapCoin !== undefined)) this.publish();
  }

  private replaySubscriberLists(subscriber: Subscriber, connection: Connection | null): void {
    const { request } = subscriber;
    const serves = connection && fitsExpected(request, connection.expected);
    // Between two sockets a new screen starts from the same prices as the others.
    if (serves) this.replayPrices(subscriber, connection);
    if (serves && connection.source && !this.narrowed && this.active.has(subscriber) && this.connection === connection) this.replayLists(request, connection);
    subscriber.pending = false;
  }

  /** Tells the screens which carried prices reached their limit. A hidden tab waits: nobody reads them. */
  private checkPrices(): void {
    this.cancelPriceCheck?.();
    this.cancelPriceCheck = null;
    const connection = this.connection;
    if (!connection || !this.deps.visible()) return;
    for (const frame of connection.priceValues.lapse(this.now())) this.sendPrices(connection, frame);
    const left = connection.priceValues.nextLapse() - this.now();
    if (this.connection !== connection || left === Infinity) return;
    this.cancelPriceCheck = this.deps.schedule(() => this.checkPrices(), Math.min(left, PRICE_CHECK_MS));
  }

  private sendPrices(connection: Connection, frame: StreamPriceFrame | undefined): void {
    if (!frame) return;
    const { prices, removed, lapsed, ...stamp } = frame;
    for (const subscriber of [...this.subscribers]) {
      const { listener } = subscriber.request;
      if (subscriber.pending || !subscriber.priceCoins.size || !listener.prices || !this.active.has(subscriber) ||
        !fitsExpected(subscriber.request, connection.expected) || this.connection !== connection) continue;
      const rows = prices.filter(price => subscriber.priceCoins.has(price.coin_type));
      const missing = removed?.filter(coin => subscriber.priceCoins.has(coin));
      const old = lapsed?.filter(coin => subscriber.priceCoins.has(coin));
      if (rows.length || missing?.length || old?.length) safely(() => listener.prices!({
        ...stamp, prices: rows, ...(missing?.length && { removed: missing }), ...(old?.length && { lapsed: old }),
      }));
    }
  }

  private replayPrices(subscriber: Subscriber, connection: Connection): void {
    const { prices } = subscriber.request.listener;
    if (!prices) return;
    for (const coin of subscriber.priceCoins) {
      if (!this.active.has(subscriber) || this.connection !== connection) return;
      const frame = connection.priceValues.replay(coin);
      if (frame) safely(() => prices(frame));
    }
  }

  private replayLists(request: MarketStreamRequest, connection: Connection): void {
    const tape = connection.coinTape;
    if (tape && request.swapCoin === connection.held.swapCoin && request.swapCoin === connection.swapCoin) {
      safely(() => request.listener.coinTape?.(tape.swaps, null, tape));
    }
    const snapshot = connection.rankSnapshot;
    if (request.homeRank && snapshot) safely(() => request.listener.homeRank?.(snapshot, true));
    const heldLanes = new Set(connection.held.homeLanes);
    for (const lane of request.homeLanes ?? []) {
      const view = connection.laneStates.get(lane)?.view;
      if (view && heldLanes.has(lane)) safely(() => request.listener.homeLane?.(lane, view, connection.homeLaneMetricsSupported === true, false));
    }
    if (request.discovery) for (const { page } of connection.discoveryPages.values()) safely(() => request.listener.discovery?.(page));
  }

  private notifyFence(subscriber: Subscriber, key: string, pool: Pool, tapeResumed = false): void {
    const checkpoint = Math.max(pool.fence ?? 0, pool.seen);
    const devHealth = pool.devHealth;
    const coin = devHealth && coinKey(devHealth.coin);
    const last = [pool.cursor, pool.fencedAt, pool.tradeCursor, pool.missing].filter((cursor) => cursor != null && cursorCheckpoint(cursor) === pool.lastEvent).sort((a, b) => compareEventCursors(a!, b!)).at(-1);
    safely(() => subscriber.request.listener.fence?.(key, checkpoint, {
      lastEvent: pool.lastEvent,
      ...(last ? { last } : {}),
      ...(coin && coin === coinKey(subscriber.request.coin) && { devHealth }),
      ...(pool.unpriced ? { priceMissing: true, unpriced: pool.unpriced } : {}),
      ...(pool.priced ? { priced: pool.priced } : {}),
      ...(pool.missing ? { announced: pool.missing } : {}),
      ...(tapeResumed ? { tapeResumed: true } : {}),
      ...(pool.replaying && pool.cursor && withinReplay(pool, pool.cursor) && pool.cursor !== pool.replayThrough ? { through: pool.replayThrough } : {}),
    }));
  }

  /** Tells the pool's subscribers its (new) fence. */
  private fenced(connection: Connection, key: string, pool: Pool): void {
    for (const subscriber of [...this.subscribers]) {
      if (this.connection !== connection || pool.fence === null) return;
      if (subscriber.pools.has(key) && this.active.has(subscriber) && this.serves(subscriber, key)) this.notifyFence(subscriber, key, pool, pool.tapeResumed);
    }
  }

  private poolState(subscriber: Subscriber, key: string): MarketStreamState {
    const connection = this.connection;
    if (this.narrowed) return "paused";
    if (!connection || !this.serves(subscriber, key)) return "over_budget";
    return this.servedState(connection, connection.pools.get(key)!);
  }

  /** The state of a pool this tab streams. */
  private servedState(connection: Connection, pool: Pool): MarketStreamState {
    switch (this.socket) {
      case "refused": return "unavailable";
      case "paused": return "paused";
      case "reconnecting": return "reconnecting";
      case "connecting": return "connecting";
    }
    if (pool.cancelRefence) return "recovering";
    if (pool.fence !== null) return connection.upstream === "ok" ? "live" : "stale";
    // Refused, or held back while a refusal's wait or the tab's own pace lasts: its screens poll.
    const waits = pool.awaiting && (this.cancelRetry || this.cancelJoinRetry || (this.cancelSetSlot && this.longSetWait));
    if (pool.relay === "unavailable" || waits) return "unavailable";
    return pool.relay === "recovering" || connection.upstream === "recovering" ? "recovering" : "connecting";
  }

  private summaryState(subscriber: Subscriber, states: readonly MarketStreamState[]): MarketStreamState {
    const connection = this.connection;
    const { request } = subscriber;
    if (this.narrowed) return "paused";
    if (!connection || !fitsExpected(request, connection.expected)) return "over_budget";
    const all = [...states];
    if (request.presale && request.presale !== connection.presale ||
      [...subscriber.priceCoins].some((coin) => !connection.priceCoins.has(coin))) all.push("over_budget");
    // Only the relay's hello can tell Home that lanes are unsupported. A
    // ticket cooldown must not turn a retry into an open for 24 row pools.
    if (this.socket === "refused") all.push(request.homeLanes?.length ? "reconnecting" : "unavailable");
    else if (this.socket !== "open") all.push(this.socket);
    else {
      all.push(...topicStates(connection, request, subscriber.priceCoins));
    }
    return SUMMARY_ORDER.find((state) => all.includes(state)) ?? "live";
  }

  /** Tells every subscriber each pool state that changed, then its summary, then the coin observers. */
  private publish(): void {
    for (const subscriber of [...this.subscribers]) {
      if (!this.active.has(subscriber)) continue;
      const { listener } = subscriber.request;
      const states: MarketStreamState[] = [];
      for (const key of subscriber.request.pools) {
        const state = this.poolState(subscriber, key);
        states.push(state);
        if (subscriber.poolStates.get(key) === state) continue;
        subscriber.poolStates.set(key, state);
        if (listener.pool) safely(() => listener.pool!(key, state, this.heardAt === undefined ? 0 : this.now() - this.heardAt));
      }
      if (!this.active.has(subscriber)) continue;
      this.publishSummary(subscriber, states);
    }
    this.observed();
  }

  private publishSummary(subscriber: Subscriber, states: readonly MarketStreamState[]): void {
    const state = this.summaryState(subscriber, states);
    const waitsForReplay = subscriber.pending && (subscriber.priceCoins.size > 0 || subscriber.request.swapCoin !== undefined);
    if (subscriber.state === state || (state === "live" && waitsForReplay)) return;
    subscriber.state = state;
    safely(() => subscriber.request.listener.state(state));
  }

  private presaleState(connection: Connection, checkpoint: number | null): void {
    if (connection.presaleFence === checkpoint) return;
    connection.presaleFence = checkpoint;
    this.notifyPresale(connection);
  }

  private notifyPresale(connection: Connection): void {
    const checkpoint = connection.upstream === "ok" ? connection.presaleFence : null;
    for (const subscriber of [...this.subscribers]) {
      const { request } = subscriber;
      if (request.presale && request.presale === connection.presale && this.active.has(subscriber)) safely(() => request.listener.presaleReady?.(checkpoint));
    }
  }

  /** The state of each pool of `coin` this tab streams. */
  private coinPools(coin: string): Map<string, MarketStreamState> {
    const pools = new Map<string, MarketStreamState>();
    const connection = this.connection;
    if (!connection) return pools;
    for (const [key, pool] of connection.pools) if (pool.coin === coin) pools.set(key, this.narrowed ? "paused" : this.servedState(connection, pool));
    return pools;
  }

  /** Tells each observer whose coin's pools changed state. */
  private observed(): void {
    for (const observer of [...this.observers]) {
      const pools = this.coinPools(observer.coin);
      const late = this.connection?.late === true;
      const live = pools.size > 0 && [...pools.values()].every((state) => state === "live");
      const from = live ? this.heardFrom(observer, pools.keys()) : null;
      const seen = [...pools].map(([key, state]) => `${key}=${state}`).join(",") + (late ? ",late" : "") + `@${from}`;
      if (observer.seen === seen || !this.observers.has(observer)) continue;
      observer.seen = seen;
      // Every change of any pool's state is told; `live` may repeat, so listeners treat it as a level.
      safely(() => observer.listener.live(live, pools, late, from));
    }
  }

  /** The checkpoint after which `observer` gets every trade of these live pools. A replay's own trades count once it is over. */
  private heardFrom(observer: Observer, keys: Iterable<string>): number {
    let from = 0;
    for (const key of keys) {
      const pool = this.connection!.pools.get(key)!;
      let heard = observer.heard.get(key);
      if (heard?.fenceNo !== pool.fenceNo) {
        const replayed = pool.replaying ? cursorCheckpoint(pool.replayThrough) ?? 0 : 0;
        heard = { fenceNo: pool.fenceNo, from: Math.max(pool.lastEvent, replayed) };
        observer.heard.set(key, heard);
      }
      from = Math.max(from, heard.from);
    }
    return from;
  }

  private publishRank(connection: Connection, snapshot: HomeRankSnapshot, catchUp: boolean): void {
    for (const subscriber of [...this.subscribers]) {
      if (subscriber.request.homeRank && this.active.has(subscriber) && fitsExpected(subscriber.request, connection.expected)) {
        safely(() => subscriber.request.listener.homeRank?.(snapshot, catchUp));
      }
    }
  }

  private publishLane(connection: Connection, lane: AppHomeColumn, view: HomeLaneView, delta: boolean): void {
    for (const subscriber of [...this.subscribers]) {
      if (subscriber.request.homeLanes?.includes(lane) && !subscriber.pending && this.active.has(subscriber) && fitsExpected(subscriber.request, connection.expected)) {
        safely(() => subscriber.request.listener.homeLane?.(lane, view, connection.homeLaneMetricsSupported === true, delta));
      }
    }
  }

  private connectivityChanged(): void {
    const connection = this.connection;
    if (!connection) return;
    if (this.deps.connectivity?.online() === false) {
      tellLanded();
      if (this.socket !== "paused" || this.cancelReconnect) this.pause();
      return;
    }
    this.resume();
  }

  /** Connects a paused tab that may hold a socket. */
  private resume(): void {
    if (!this.connection || this.socket !== "paused" || !this.awake() || this.cancelReconnect) return;
    this.retry(this.connection, Math.round(RECONNECT_MIN_MS * (1 + this.deps.random() / 2)));
  }

  private resumeTradeHints(): void {
    const current = this.connection;
    if (!current?.source) return;
    for (const [key, pool] of current.pools) if (!pool.cancelHint) this.repairHints(current, key, pool);
  }

  private visibility(): void {
    if (this.deps.visible()) return this.shown();
    if (!this.connection?.source || this.cancelHidden) return;
    // A socket that watches no pool or price (hints only) has nothing to keep for a quick return.
    if (!this.connection.pools.size && !this.connection.priceCoins.size && !this.connection.swapCoin) return this.pause();
    this.cancelHidden = this.deps.schedule(() => {
      this.cancelHidden = null;
      if (this.awake()) this.narrow();
      else this.pause();
    }, HIDDEN_GRACE_MS);
  }

  private shown(): void {
    this.cancelHidden?.();
    this.cancelHidden = null;
    if (this.narrowed) this.widen();
    else this.connection?.priceValues.shown(this.now());
    this.checkPrices();
    this.resumeTradeHints();
    const connection = this.connection;
    if (connection?.source && connection.rankSnapshot) this.publishRank(connection, connection.rankSnapshot, true);
    if (!connection || connection.source) return;
    this.hints ??= beginMarketHints(() => this.hintDemandEnded());
    // To a screen in view `paused` means offline: a tab that comes back offline is told again.
    for (const subscriber of this.subscribers) subscriber.poolStates.clear();
    // Shown again: connect at once, past any pending backoff or refusal (a refusal still in force answers at once).
    this.cancelReconnect?.();
    this.cancelReconnect = null;
    this.connect();
  }

  private pause(): void {
    if (!this.connection) return;
    this.drop();
    // Hint clients wait for the hello that follows the tab's return, not open their own socket.
    this.hints?.disconnected();
    this.socket = "paused";
    this.publish();
  }

  private close(): void {
    this.cancelLinger?.();
    this.cancelLinger = null;
    this.drop();
    this.connection = null;
    this.narrowed = false;
    this.checkPrices();
    this.hints?.stop();
    this.hints = null;
    this.stopVisibility?.();
    this.stopVisibility = null;
    this.stopConnectivity?.();
    this.stopConnectivity = null;
    this.observed();
  }

  /** Ends the current source and every timer that belongs to it; pools lose their fences. */
  private drop(deadline = false): void {
    const connection = this.connection;
    this.cancelAnswer?.();
    this.cancelAnswer = null;
    this.cancelTapeRetry?.();
    this.cancelTapeRetry = null;
    this.cancelCueRetry?.();
    this.cancelCueRetry = null;
    this.cancelJoinRetry?.();
    this.cancelJoinRetry = null;
    this.cancelRetry?.();
    this.cancelRetry = null;
    this.cancelSetSlot?.();
    this.cancelSetSlot = null;
    this.setTimes = [];
    this.cancelHello?.();
    this.cancelHello = null;
    this.cancelHeartbeat?.();
    this.cancelHeartbeat = null;
    this.cancelReconnect?.();
    this.cancelReconnect = null;
    this.cancelHidden?.();
    this.cancelHidden = null;
    this.cancelStable?.();
    this.cancelStable = null;
    if (!connection) return;
    connection.priceValues.carry(this.now());
    connection.source?.close(deadline);
    connection.source = null;
    connection.hello = false;
    connection.upstream = "ok";
    connection.lanesStale = false;
    connection.late = false;
    connection.unavailableLast = false;
    connection.held = NO_TOPICS;
    connection.heldPriceCoins = new Set();
    connection.readyPrices.clear();
    connection.sent = null;
    connection.settable = false;
    connection.wideSets = false;
    connection.homeRankSupported = false;
    connection.rankSnapshot = undefined;
    connection.homeLanesSupported = false;
    connection.homeLaneUpstream = false;
    connection.homeLaneMetricsSupported = false;
    connection.homeLaneHolderBaselineSupported = false;
    connection.homeLaneRecentVolumeSupported = false;
    connection.homeLaneRowStatsSupported = false;
    connection.homeLaneTraderStatsSupported = false;
    connection.laneStates.clear();
    connection.discoverySupported = false;
    connection.tradeCuesSupported = false;
    connection.coinTapeSupported = false;
    this.clearCoinTape(connection);
    connection.discoveryPages.clear();
    connection.leavingPresale = null;
    connection.presaleAwaiting = false;
    this.presaleState(connection, null);
    connection.presaleSeen = 0;
    for (const [key, pool] of [...connection.pools, ...connection.leaving]) {
      this.tellMissing(key, pool);
      unfence(pool, "waiting");
      pool.summary = null;
    }
    connection.leaving.clear();
    this.checkPrices();
  }

  private connect(): void {
    const connection = this.connection;
    if (!connection) return;
    if (this.deps.connectivity?.online() === false) return this.pause();
    if (nothingWanted(this.wanted())) {
      if (!hasHintDemand()) return this.close();
      // Open for hints alone, even if their transport is still waiting to retry.
      this.empty(connection);
    }
    const params = new URLSearchParams();
    params.set("activity", "true");
    const initial = topics(connection);
    for (const key of initial.pools) {
      const pool = connection.pools.get(key)!;
      params.append("pool", key);
      if (pool.resumeTrade) params.append("resume", `${key}~${pool.resumeTrade}`);
    }
    for (const coin of initial.priceCoins) params.append("price_coin", coin);
    if (connection.presale) params.set("presale", connection.presale);
    this.socket = "connecting";
    const source = this.deps.createSource(`${MARKET_STREAM_PATH}?${params}`);
    connection.source = source;
    // Discovery and Home ranking join by `set` after the gateway advertises it. An older gateway can still carry the other topics.
    connection.held = initial;
    connection.heldPriceCoins = new Set(connection.held.priceCoins);
    const opened = new Set(initial.pools);
    for (const [key, pool] of connection.pools) pool.awaiting = !opened.has(key);
    connection.presaleAwaiting = false;
    connection.hello = false;
    connection.upstream = "ok";
    connection.unavailableLast = false;
    this.publish();
    const current = () => this.connection === connection && connection.source === source;
    /** For what the screens read. A narrowed tab's screens are paused, even before the relay stops sending. */
    const reading = () => current() && !this.narrowed;
    // Only a missing hello ends a socket that answers: a pool without its fence is that pool's alone.
    this.cancelHello = this.deps.schedule(() => { if (current()) this.reconnect(true); }, HELLO_DEADLINE_MS);
    let heartbeatTimeoutMs: number | null = null;
    const expectHeartbeat = () => {
      if (!current()) return;
      this.heardAt = this.now();
      if (heartbeatTimeoutMs === null) return;
      this.cancelHeartbeat?.();
      this.cancelHeartbeat = this.deps.schedule(() => {
        if (current()) this.reconnect(true);
      }, heartbeatTimeoutMs);
    };
    const confirmPong = (checkpoint: unknown) => {
      // The handshake pong is the first confirmed upstream heartbeat.
      if (heartbeatTimeoutMs === MARKET_STREAM_BUDGET.heartbeatTimeoutMs) expectHeartbeat();
      if (typeof checkpoint !== "number" || !Number.isSafeInteger(checkpoint) || checkpoint < 0) return;
      // A pong before the answer that adds the presale is not this presale's. One for a presale left
      // while its `set` was in flight is the leaving presale's, so it comes back ready.
      const away = connection.leavingPresale;
      if (connection.upstream === "recovering") return;
      if (connection.presale !== undefined && !connection.presaleAwaiting) {
        this.presaleState(connection, checkpoint);
        this.publish();
      }
      else if (away && away.id === connection.held.presale) away.fence = checkpoint;
    };
    // Anything after an `unavailable` shows this relay keeps the socket open (an older one closes it at once).
    source.addEventListener("heartbeat", ({ data }) => {
      if (!current()) return;
      connection.unavailableLast = false;
      expectHeartbeat();
      if (!data || !reading()) return;
      const heartbeat = readObject(data);
      const clock = displayPriceClockSchema.safeParse(heartbeat?.prices);
      if (clock.success) {
        const change = connection.priceValues.advance(clock.data, this.now());
        for (const price of change?.prices ?? []) connection.readyPrices.add(price.coin_type);
        this.sendPrices(connection, change);
        if (change && current()) this.publish();
      }
      const held = connection.held.homeLanes;
      if (!held?.length) return;
      // The relay sends each complete batch before the heartbeat. A missing last
      // part or final delta has no later delta to expose the gap on a quiet lane.
      const sequences = heartbeat?.lane_seq;
      if (!sequences || typeof sequences !== "object") return; // Older gateway.
      for (const lane of held) {
        const seq = (sequences as Record<string, unknown>)[lane];
        if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) continue;
        const state = connection.laneStates.get(lane);
        if (state?.pending || state?.view?.seq !== seq) return this.reconnect();
      }
    });
    source.addEventListener("status", (event) => { if (current()) this.status(connection, event.data ?? ""); });
    source.addEventListener("market", (event) => { if (!current()) return; connection.unavailableLast = false; this.market(connection, event.data ?? ""); });
    // The rank cache can expire while the price socket remains healthy. A new snapshot reestablishes the rank baseline.
    source.addEventListener("home_rank_unavailable", () => {
      if (!current() || !connection.held.homeRank || !connection.rankSnapshot) return;
      connection.rankSnapshot = undefined;
      this.publish();
    });
    source.addEventListener("home_rank", ({ data }) => {
      if (!reading() || !connection.homeRankSupported || !connection.held.homeRank || !data || data.length > MARKET_STREAM_BUDGET.maxChunkBytes) return;
      const frame = homeRankSnapshotSchema.safeParse(readObject(data));
      if (!frame.success) return;
      const { kind, revision } = frame.data;
      const last = connection.rankRevision;
      if ((last?.kind === kind && revision < last.revision) ||
        (connection.rankSnapshot?.kind === kind && revision === connection.rankSnapshot.revision)) return;
      const catchUp = connection.rankSnapshot?.kind !== kind;
      connection.rankRevision = { kind, revision };
      connection.rankSnapshot = frame.data;
      if (this.deps.visible()) this.publishRank(connection, frame.data, catchUp);
      this.publish();
    });
    // One lane's snapshot parts or delta. A frame out of sequence (one was lost) reopens the socket,
    // whose next `set` sends each lane whole again.
    source.addEventListener("home_lane", ({ data }) => {
      if (!reading() || !connection.homeLanesSupported || !data || data.length > MARKET_STREAM_BUDGET.maxChunkBytes) return;
      const frame = homeLaneFrameSchema.safeParse(readObject(data));
      if (!frame.success || !connection.held.homeLanes?.includes(frame.data.lane)) return;
      const lane = frame.data.lane;
      const before = connection.laneStates.get(lane) ?? EMPTY_HOME_LANE;
      const next = applyHomeLaneFrame(before, frame.data);
      if (!next) return this.reconnect();
      connection.laneStates.set(lane, next);
      if (next.view && next.view !== before.view) this.publishLane(connection, lane, next.view, !frame.data.part);
      if (!before.view && next.view) {
        this.publish();
        if (connection.tradeCues && !connection.held.tradeCues) this.sync();
      }
    });
    source.addEventListener("discovery", (event) => {
      if (reading()) this.discover(connection, event.data ?? "");
    });
    source.addEventListener("tape", (event) => {
      if (current()) this.tape(connection, event.data ?? "");
    });
    source.addEventListener("trade_cue", (event) => {
      if (!current() || connection.upstream !== "ok" || !connection.held.tradeCues || !this.deps.visible() || !event.data || event.data.length > MARKET_STREAM_BUDGET.maxChunkBytes) return;
      const cue = marketTradeCueSchema.safeParse(readObject(event.data));
      if (!cue.success || !connection.heldPriceCoins.has(cue.data.coin_type)) return;
      for (const subscriber of [...this.subscribers]) {
        const { listener } = subscriber.request;
        if (!listener.tradeCue || !subscriber.priceCoins.has(cue.data.coin_type) || !this.active.has(subscriber) || !fitsExpected(subscriber.request, connection.expected) || !current()) continue;
        safely(() => listener.tradeCue!(cue.data));
      }
    });
    source.addEventListener("coin_tape", ({ data }) => {
      if (reading() && data) this.coinTapeFrame(connection, data);
    });
    source.addEventListener("price_status", ({ data }) => {
      if (!current() || !data || data.length > MARKET_STREAM_BUDGET.maxChunkBytes) return;
      const status = readObject(data);
      const missing = connection.wideSets && Array.isArray(status?.missing) ? new Set(status.missing) : null;
      const ready = missing ? [...connection.heldPriceCoins].filter((coin) => !missing.has(coin)) : status?.ready;
      if (!Array.isArray(ready) || ready.some((coin) => typeof coin !== "string" || !connection.heldPriceCoins.has(coin))) return;
      connection.readyPrices = new Set(ready);
      this.publish();
    });
    source.addEventListener("prices", (event) => {
      if (!reading() || !event.data || event.data.length > MARKET_STREAM_BUDGET.maxChunkBytes) return;
      let frame: DisplayPriceFrame;
      try {
        frame = displayPriceFrameSchema.parse(JSON.parse(event.data));
      } catch {
        return;
      }
      const progressed = frame.prices.some(({ coin_type }) => !connection.readyPrices.has(coin_type) || !connection.priceValues.confirmed(coin_type));
      const change = connection.priceValues.receive(frame, connection.heldPriceCoins, this.now());
      if (!change) return;
      for (const price of frame.prices) if (connection.heldPriceCoins.has(price.coin_type)) connection.readyPrices.add(price.coin_type);
      this.sendPrices(connection, change);
      if ((progressed || change.removed) && current()) this.publish();
    });
    source.addEventListener("stats", (event) => {
      if (!current() || !event.data || event.data.length > MARKET_STREAM_BUDGET.maxChunkBytes) return;
      let frame: CoinStatsFrame;
      try {
        frame = coinStatsFrameSchema.parse(JSON.parse(event.data));
        const provenance = parseInfraProvenance(frame.provenance);
        if (provenance.checkpoint !== frame.checkpoint || deploymentMismatch(provenance, connection.expected)) return;
      } catch {
        return;
      }
      // A leaving pool keeps its stats current (no screen hears them), so it comes back with the newest.
      const target = connection.pools.get(frame.pool_key) ?? connection.leaving.get(frame.pool_key);
      if (target?.fence == null) return;
      // One coin can span two pools (curve, then venue): only its newest stats count, from either pool.
      const others = [...connection.pools.values(), ...connection.leaving.values()].filter((pool) => pool.stats?.coin === frame.coin);
      const newer = ({ checkpoint, cursor }: CoinStatsFrame): boolean => checkpoint > frame.checkpoint || (checkpoint === frame.checkpoint && compareEventCursors(cursor, frame.cursor) > 0);
      if (others.some((pool) => newer(pool.stats!))) return;
      for (const pool of others) pool.stats = undefined;
      target.stats = frame;
      for (const subscriber of [...this.subscribers]) {
        const { listener } = subscriber.request;
        if (listener.stats && subscriber.pools.has(frame.pool_key) && this.active.has(subscriber) && this.serves(subscriber, frame.pool_key) && current()) safely(() => listener.stats!(frame));
      }
    });
    // A deployment mismatch (or an older relay giving up): the relay ends this socket; reconnect with backoff.
    source.addEventListener("resync", () => { if (current()) this.reconnect(); });
    source.addEventListener("presale", (event) => {
      if (!reading() || (connection.presaleFence === null && !connection.leavingPresale) || !event.data || event.data.length > MARKET_STREAM_BUDGET.maxChunkBytes) return;
      let frame: PresaleMarketFrame;
      try {
        frame = presaleMarketFrameSchema.parse(JSON.parse(event.data));
      } catch {
        return;
      }
      const checkpoint = Number(frame.cursor.split(":", 1)[0]);
      const away = connection.leavingPresale;
      if (away?.id === frame.presale_id) away.seen = Math.max(away.seen, checkpoint);
      if (connection.presaleFence === null || frame.presale_id !== connection.presale) return;
      connection.presaleSeen = Math.max(connection.presaleSeen, checkpoint);
      for (const subscriber of [...this.subscribers]) {
        if (current() && this.active.has(subscriber) && subscriber.request.presale === frame.presale_id) {
          safely(() => subscriber.request.listener.presale?.(frame, connection.upstream !== "ok" || checkpoint <= connection.presaleFence!));
        }
      }
    });
    // A drop after the stream opened: retried with backoff.
    source.addEventListener("error", () => { if (current()) this.reconnect(); });
    source.addEventListener("set", (event) => {
      const sent = connection.sent;
      const answer = current() && sent ? readObject(event.data ?? "") : null;
      if (!answer || answer.seq !== sent!.seq) return;
      const held = readHeld(answer.held);
      if (!held) return this.reconnect();
      const retryMs = typeof answer.retry_ms === "number" && Number.isFinite(answer.retry_ms) && answer.retry_ms >= 0 ? answer.retry_ms : SET_RETRY_MS;
      this.answered(connection, sent!, held, answer.ok === true ? null : retryMs, answer.reason);
    });
    // The socket is off or backing off for `data` ms: polls carry the page until then. A pool change, or
    // the tab shown again, asks the source again, and it answers at once while the wait lasts.
    source.addEventListener("refused", (event) => {
      if (!current()) return;
      this.hints?.disconnected();
      this.drop();
      this.socket = "refused";
      this.retry(connection, Math.max(0, Number(event.data) || 0));
      this.publish();
    });
    source.addEventListener("hint", (event) => {
      if (!current() || !event.data) return;
      try {
        const hint = JSON.parse(event.data) as Record<string, unknown>;
        if (hint.type === "hello" && parseInfraProvenance(hint.provenance).network === "mainnet" && !connection.hello) {
          connection.hello = true;
          connection.settable = hint.set === true;
          connection.wideSets = hint.wide_sets === true;
          connection.homeRankSupported = hint.home_rank === true;
          connection.homeLanesSupported = hint.home_lanes === true;
          connection.homeLaneUpstream = hint.home_lane_upstream === true;
          connection.homeLaneMetricsSupported = connection.homeLanesSupported && hint.home_lane_metrics === true;
          connection.homeLaneHolderBaselineSupported = hint.home_lane_holder_baseline === true;
          connection.homeLaneRecentVolumeSupported = hint.home_lane_recent_volume === true;
          connection.homeLaneRowStatsSupported = hint.home_lane_row_stats === true;
          connection.homeLaneTraderStatsSupported = hint.home_lane_trader_stats === true;
          connection.discoverySupported = hint.discovery === true;
          connection.tradeCuesSupported = hint.trade_cues === true;
          connection.coinTapeSupported = hint.coin_tape === true;
          connection.independentPrices = hint.price_status === true;
          if (!connection.discoverySupported) connection.held = { ...connection.held, discovery: false };
          this.socket = "open";
          this.cancelHello?.();
          this.cancelHello = null;
          this.cancelStable?.();
          this.cancelStable = this.deps.schedule(() => {
            this.cancelStable = null;
            this.attempts = 0;
            this.oldRelayWaits = 0;
          }, STABLE_MS);
          if (hint.heartbeat === true) {
            heartbeatTimeoutMs = hint.heartbeat_ms === MARKET_STREAM_BUDGET.heartbeatMs
              ? MARKET_STREAM_BUDGET.heartbeatTimeoutMs
              : LEGACY_HEARTBEAT_TIMEOUT_MS;
            expectHeartbeat();
          }
          this.publish();
          this.helloSync(connection);
        } else if (connection.hello && hint.type === "pong") {
          confirmPong(hint.presale_checkpoint);
        }
      } catch { /* The hint carrier refuses malformed hints independently. */ }
      if (current()) this.hints?.frame(event.data);
    });
  }

  /** After the hello: what changed before it goes by `set`, or, on an older relay without `set`, by a new socket. */
  private helloSync(connection: Connection): void {
    // Recompute actual demand on negotiation, including after a reconnect
    // to an older gateway. A row outside the negotiated budget stays over_budget.
    const oversized = connection.pools.size > MARKET_STREAM_BUDGET.maxPoolsPerClient ||
      connection.priceCoins.size > MARKET_STREAM_BUDGET.maxPriceCoinsPerClient;
    if (connection.settable) {
      if (oversized || (connection.wideSets && this.subscribers.length)) return this.reconcile();
      return this.sync();
    }
    if (oversized) {
      this.change(connection, this.wanted());
      this.publish();
    }
    if (sameTopics(topics(connection), connection.held)) return;
    const wanted = this.wanted();
    if (!nothingWanted(wanted)) this.redial(wanted);
    // Kept for hint clients, but this relay cannot drop the topics: they fall back to their own socket.
    else this.close();
  }

  /**
   * A `status` frame. Per pool: `live` (a fence), `recovering` (the relay is fencing it again) or
   * `unavailable` (the reader does not know it). Without a pool, the relay's upstream: `recovering`
   * (lost, reconnecting), `stale` (no progress) and `fresh`. A status this hub cannot read changes nothing.
   */
  private status(connection: Connection, data: string): void {
    const status = readObject(data);
    if (!status) return;
    connection.unavailableLast = status.state === "unavailable" && typeof status.pool_key === "string";
    if (status.state === "recovering" && typeof status.pool_key !== "string") {
      this.hints?.disconnected();
      this.clearCoinTape(connection);
      connection.discoveryPages.clear();
      connection.rankSnapshot = undefined;
      if (!connection.independentPrices) connection.readyPrices.clear();
      this.presaleState(connection, null);
      connection.leavingPresale = null;
    }
    const previous = connection.upstream;
    let changed: boolean;
    if (typeof status.pool_key === "string") changed = this.poolStatus(connection, status.pool_key, status);
    else if (status.home_lanes === true) changed = lanesStatus(connection, status.state);
    else changed = this.upstreamHints(connection, status.state);
    if (previous !== connection.upstream && connection.presaleFence !== null) this.notifyPresale(connection);
    if (changed && this.connection === connection) {
      this.publish();
      if (status.state === "fresh") this.sync();
    }
  }

  /** The relay's upstream status; the hints carried on this socket hear when it stalls and resumes. */
  private upstreamHints(connection: Connection, state: unknown): boolean {
    if (state === "stale") this.hints?.stale();
    else if (state === "fresh") this.hints?.fresh();
    return upstreamStatus(connection, state);
  }

  /** A `status` naming a pool; false when it changes nothing. */
  private poolStatus(connection: Connection, key: string, status: Record<string, unknown>): boolean {
    // A leaving pool keeps its fence current; an awaiting one hears nothing before the `set` answer.
    const pool = connection.pools.get(key) ?? connection.leaving.get(key);
    if (!pool || pool.awaiting) return false;
    switch (status.state) {
      case "live":
        if (!this.fence(connection, key, pool, status)) unfence(pool, "recovering");
        return true;
      case "recovering":
        this.tellMissing(key, pool);
        unfence(pool, "recovering");
        return true;
      case "unavailable":
        this.tellMissing(key, pool);
        // An older relay closes the socket right after; this relay asks again every minute and may send `live`.
        unfence(pool, "unavailable");
        return true;
      default:
        return false;
    }
  }

  /** Fences `pool` from a `status: live`; false when the status is not a valid fence for this stream. */
  private fence(connection: Connection, key: string, pool: Pool, status: Record<string, unknown>): boolean {
    let provenance: ReturnType<typeof parseInfraProvenance>;
    try {
      provenance = parseInfraProvenance(status.provenance);
    } catch {
      return false;
    }
    const checkpoint = status.checkpoint;
    const cursor = status.cursor;
    if (typeof checkpoint !== "number" || !Number.isSafeInteger(checkpoint) || checkpoint < 0 || provenance.checkpoint !== checkpoint ||
      deploymentMismatch(provenance, connection.expected) || typeof cursor !== "string" || !EVENT_CURSOR.test(cursor)) return false;
    const lastEvent = Number(cursor.split(":")[0]);
    if (BigInt(cursor.split(":")[0]) > BigInt(checkpoint)) return false;
    pool.cancelRefence?.();
    clearTradeHints(pool);
    const resumed = status.resumed === true && pool.resumeTrade === cursor;
    const through = status.replay_through;
    // An older relay cannot mark the last replayed frame; treat its fenced checkpoint quietly.
    const replayThrough = !resumed ? undefined : typeof through === "string" && EVENT_CURSOR.test(through)
      ? through
      : [checkpoint, 4294967295, 4294967295, 4294967295].join(":");
    const tapeResumed = !!pool.resumeTrade && (resumed || status.tape_resumed === true);
    if (!tapeResumed) pool.resumeTrade = undefined;
    // A replay or a later trade can move the fence seen by late subscribers. Preserve the snapshot's own cut.
    const devHealth = poolDevHealth(status.dev_health, checkpoint);
    pool.devHealth = devHealth && { ...devHealth, asOf: checkpoint };
    Object.assign(pool, { fenceNo: ++this.fenceCount, fence: checkpoint, covered: lastEvent, seen: checkpoint, lastEvent, cursor: resumed ? cursor : null, fencedAt: cursor, tradeCursor: pool.resumeTrade ?? null, tapeResumed: tapeResumed || undefined, replayThrough, replaying: resumed || undefined, ...fencePrice(status.price_missing === true, replayThrough ?? cursor), relay: "waiting", cancelRefence: null });
    // A bid placed while the stream was away has no frame of its own.
    if (status.opening_round && !this.narrowed) safely(() => publishChartRound({ poolKey: key, openingRound: parseOpeningRound(status.opening_round, "opening_round"), provenance }));
    this.fenced(connection, key, pool);
    return true;
  }

  /**
   * A frame was lost or unusable for a fenced pool: it is fenced again here, at the newest checkpoint
   * the stream reached, so its screens read history through it. The socket and other pools go on.
   */
  private refenceLocally(connection: Connection, key: string, pool: Pool, checkpoint: number | null): void {
    this.tellMissing(key, pool);
    pool.seen = Math.max(pool.fence ?? 0, pool.seen, checkpoint ?? 0);
    // Screens that join before the new fence need history through here too.
    pool.lastEvent = Math.max(pool.lastEvent, pool.seen);
    // One re-fence at a time; repeats back off, so a bad frame on every trade costs few history reads.
    if (pool.cancelRefence) return;
    pool.cancelCalm?.();
    pool.cancelCalm = null;
    const wait = LOCAL_REFENCE_WAITS_MS[Math.min(pool.refences++, LOCAL_REFENCE_WAITS_MS.length - 1)]!;
    const refence = () => {
      pool.cancelRefence = null;
      if (this.connection !== connection || !connection.source || pool.fence === null) return;
      const at = Math.max(pool.fence, pool.seen);
      pool.fenceNo = ++this.fenceCount;
      pool.fence = at;
      pool.covered = at;
      pool.seen = at;
      pool.lastEvent = Math.max(pool.lastEvent, at);
      pool.cancelCalm = this.deps.schedule(() => {
        pool.cancelCalm = null;
        pool.refences = 0;
      }, REFENCE_CALM_MS);
      if (wait) this.publish();
      pool.tapeResumed = undefined;
      pool.replaying = undefined;
      pool.resumeTrade = undefined;
      this.fenced(connection, key, pool);
      this.observed();
    };
    if (!wait) return refence();
    // Meanwhile the pool is `recovering`: its frames are dropped and its screens poll.
    pool.cancelRefence = this.deps.schedule(refence, wait);
    this.publish();
  }

  /** A frame no pool can be blamed for: every fenced pool reads again. */
  private refenceAll(connection: Connection): void {
    for (const [key, pool] of connection.pools) if (pool.fence !== null && this.connection === connection) this.refenceLocally(connection, key, pool, null);
  }

  private market(connection: Connection, data: string): void {
    const wire = readObject(data);
    if (!wire) return this.refenceAll(connection);
    const key = String(wire.pool_key ?? (wire.trade as Record<string, unknown> | undefined)?.pool_key);
    const checkpoint = cursorCheckpoint(wire.cursor);
    const pool = fencedPool(connection, key, checkpoint);
    if (!pool) return;
    if (pool.cancelRefence) {
      notePrice(pool, wire);
      this.tellMissing(key, pool);
      return passed(pool, checkpoint);
    }
    if (data.length > MARKET_STREAM_BUDGET.maxUpstreamFrameChars) {
      noteUnread(pool, wire);
      return this.refenceLocally(connection, key, pool, checkpoint);
    }
    const subscribers = this.subscribers.filter((subscriber) => subscriber.pools.has(key) && this.serves(subscriber, key));
    const charts = subscribers.filter((subscriber) => subscriber.request.migration);
    let parsed: ReturnType<typeof parseFrames>;
    try {
      parsed = parseFrames(wire, key, connection.expected, charts, this.narrowed);
    } catch {
      noteUnread(pool, wire);
      return this.refenceLocally(connection, key, pool, checkpoint);
    }
    const { frames, frame } = parsed;
    if (frame === null) return this.roundPassed(pool, String(wire.cursor), frames, data.length);
    if (!frame) return this.unread(connection, key, pool, wire.cursor);
    if (missedTrade(pool, wire)) {
      notePrice(pool, wire);
      return this.refenceLocally(connection, key, pool, checkpoint);
    }
    if (!fresh(pool, frame, wire.summary)) return;
    this.heardAt = this.now();
    // A listener may stop its subscription or replace the stream: later listeners then get nothing from this frame.
    const current = (subscriber: Subscriber) => this.connection === connection && connection.source !== null && pool.fence !== null && this.active.has(subscriber);
    const alternate = frame.type === "trade" && frame.trade.coinSwapAlternate === true;
    const replayed = alternate || wire.replayed === true || connection.upstream !== "ok" || withinReplay(pool, frame.cursor);
    const hidden = !this.deps.visible();
    const historical = replayed || hidden;
    for (const [subscriber, chartFrame] of frames) if (current(subscriber)) safely(() => subscriber.request.listener.frame?.(
      historical ? { ...chartFrame, historical: true, ...(pool.unpriced && { priceMissing: true }) } : chartFrame, data.length,
    ));
    this.deliverMarketTrade(connection, pool, frame, subscribers, current, historical, hidden && !replayed);
  }

  /** Charts take nothing from an opening round's state but that it ends the replay they wait for. */
  private roundPassed(pool: Pool, cursor: string, frames: readonly (readonly [Subscriber, ChartFrame])[], chars: number): void {
    if (!pool.replaying || cursor !== pool.replayThrough || pool.cursor === cursor) return;
    pool.cursor = cursor;
    for (const [subscriber, frame] of frames) if (this.active.has(subscriber)) safely(() => subscriber.request.listener.frame?.({ ...frame, historical: true, ...(pool.unpriced && { priceMissing: true }) }, chars));
  }

  /** A frame no screen is given. If it ends the replay they wait for, they read history instead. */
  private unread(connection: Connection, key: string, pool: Pool, cursor: unknown): void {
    const checkpoint = cursorCheckpoint(cursor);
    if (pool.replaying && cursor === pool.replayThrough && !this.narrowed) return this.refenceLocally(connection, key, pool, checkpoint);
    passed(pool, checkpoint);
  }

  private deliverMarketTrade(
    connection: Connection,
    pool: Pool,
    frame: ChartFrame,
    subscribers: readonly Subscriber[],
    current: (subscriber: Subscriber) => boolean,
    historical: boolean,
    unseen: boolean,
  ): void {
    if (frame.type !== "trade") return;
    // The screens resume their list from the last trade they were given.
    if (!this.narrowed) pool.resumeTrade = frame.trade.cursor;
    if (frame.trade.coinSwapAlternate) return;
    const trade = marketTrade(frame, pool, historical, unseen);
    for (const subscriber of subscribers) if (current(subscriber)) safely(() => subscriber.request.listener.trade?.(trade));
    this.toObservers(connection, pool, trade);
  }

  private discover(connection: Connection, data: string): void {
    if (!connection.discovery || !connection.held.discovery || data.length > MARKET_STREAM_BUDGET.maxChunkBytes) return;
    const wire = readObject(data);
    if (!wire || typeof wire.revision !== "string" || !/^(0|[1-9]\d{0,19})$/.test(wire.revision)) return;
    try {
      const provenance = parseInfraProvenance(wire.provenance);
      if (deploymentMismatch(provenance, connection.expected)) return;
      const page = parseDiscoveryResponse(wire.page);
      const section = page.section.provenance;
      if ((page.view !== "new" && page.view !== "near_graduation") ||
        !section || section.network !== provenance.network || section.deployment !== provenance.deployment || section.checkpoint !== provenance.checkpoint) return;
      const revision = BigInt(wire.revision);
      if ((connection.discoveryPages.get(page.view)?.revision ?? -1n) >= revision) return;
      connection.discoveryPages.set(page.view, { revision, page });
      for (const subscriber of [...this.subscribers]) {
        if (subscriber.request.discovery && this.active.has(subscriber) && fitsExpected(subscriber.request, connection.expected)) {
          safely(() => subscriber.request.listener.discovery?.(page));
        }
      }
      this.publish();
    } catch {
      // The first-page HTTP fallback stays on until both pages are available.
    }
  }

  private clearCoinTape(connection: Connection): void {
    connection.coinTape = undefined;
    connection.coinTapeAssembly = undefined;
  }

  private coinTapeFrame(connection: Connection, data: string): void {
    const coin = connection.held.swapCoin;
    if (!coin || data.length > MARKET_STREAM_BUDGET.maxChunkBytes) return;
    const wire = readObject(data);
    const parsed = marketCoinTapeFrameSchema.safeParse(wire);
    if (!parsed.success) {
      if (wire?.kind === "snapshot" && wire.coin === coin) {
        this.clearCoinTape(connection);
        this.publish();
      }
      return;
    }
    const frame = parsed.data;
    if (frame.kind === "swap") {
      if (frame.swap.coin_type === coin) this.coinTapeSwap(connection, coin, frame.swap);
      return;
    }
    if (frame.coin !== coin) return;
    if (frame.kind === "unavailable") {
      this.clearCoinTape(connection);
      this.publish();
      return;
    }
    const assembly = assembleCoinTape(frame, connection.coinTapeAssembly);
    if (!assembly) {
      this.clearCoinTape(connection);
      this.publish();
      return;
    }
    connection.coinTapeAssembly = frame.last ? undefined : assembly;
    if (!frame.last) return;
    connection.coinTape = assembly;
    this.notifyCoinTape(connection, coin, connection.coinTape, null);
    this.publish();
  }

  private coinTapeSwap(connection: Connection, coin: string, swap: MarketCoinSwap): void {
    const prior = connection.coinTape;
    const newest = prior?.swaps[0];
    const checkpoint = cursorCheckpoint(swap.cursor);
    if (!prior || checkpoint === null || checkpoint < prior.fromCheckpoint) return;
    if (newest && compareEventCursors(newest.cursor, swap.cursor) >= 0) return;
    connection.coinTape = {
      fromCheckpoint: prior.fromCheckpoint,
      throughCheckpoint: prior.throughCheckpoint,
      swaps: [swap, ...prior.swaps.slice(0, COIN_SWAP_TAPE_LIMIT - 1)],
    };
    const fresh = this.deps.visible() && connection.upstream === "ok" ? swap : null;
    this.notifyCoinTape(connection, coin, connection.coinTape, fresh);
  }

  private notifyCoinTape(connection: Connection, coin: string, tape: CoinTape, fresh: MarketCoinSwap | null): void {
    if (coin !== connection.swapCoin) return;
    for (const subscriber of [...this.subscribers]) {
      const { request } = subscriber;
      if (request.swapCoin !== coin || !this.active.has(subscriber) || !fitsExpected(request, connection.expected)) continue;
      safely(() => request.listener.coinTape?.(tape.swaps, subscriber.pending ? null : fresh, tape));
    }
  }

  /** Snapshot recovery contains only tape rows. Charts establish their own history at the fence. */
  private tape(connection: Connection, data: string): void {
    if (data.length > MARKET_STREAM_BUDGET.maxChunkBytes) return;
    const wire = readObject(data);
    if (!wire || typeof wire.pool_key !== "string") return;
    const key = wire.pool_key;
    const pool = connection.pools.get(key);
    if (!pool?.resumeTrade || pool.awaiting || this.narrowed) return;
    try {
      for (const { trade, checkpoint } of parseRecoveredTape(wire, key, connection.expected)) {
        if (compareEventCursors(trade.cursor, pool.resumeTrade) <= 0) continue;
        pool.resumeTrade = trade.cursor;
        if (trade.coinSwapAlternate) continue;
        const recovered: MarketTrade = { poolKey: key, checkpoint, trade, summary: null, historical: true };
        for (const subscriber of [...this.subscribers]) {
          if (subscriber.pools.has(key) && this.active.has(subscriber) && this.serves(subscriber, key)) {
            safely(() => subscriber.request.listener.trade?.(recovered));
          }
        }
        this.toObservers(connection, pool, recovered);
      }
    } catch {
      pool.resumeTrade = undefined;
    }
  }

  /** Hands a trade to the observers of its pool's coin, while `connection` is still the stream. */
  private toObservers(connection: Connection, pool: Pool, trade: MarketTrade): void {
    const current = () => this.connection === connection && connection.source !== null;
    if (!current()) return;
    if (pool.coin === null) {
      // A pool whose subscriber named no coin learns it from its first trade.
      pool.coin = coinKey((pool.summary as { coin?: unknown } | null)?.coin);
      this.observed();
    }
    if (this.narrowed) {
      for (const keeper of [...this.kept.get(pool.coin ?? "") ?? []]) safely(() => keeper.trade(trade));
      return;
    }
    for (const observer of [...this.observers]) {
      if (observer.coin === pool.coin && this.observers.has(observer) && current()) safely(() => observer.listener.trade(trade));
    }
  }

  /** `deadline`: the source missed a hello or heartbeat deadline. */
  private reconnect(deadline = false): void {
    const connection = this.connection;
    if (!connection?.source) return;
    if (this.deps.connectivity?.online() === false) return this.pause();
    const oldRelay = !deadline && connection.unavailableLast;
    this.hints?.disconnected();
    this.drop(deadline);
    this.socket = "reconnecting";
    const delay = oldRelay
      ? Math.round(Math.min(OLD_RELAY_MAX_MS, OLD_RELAY_WAIT_MS * 2 ** Math.min(this.oldRelayWaits++, 3)) * (1 + this.deps.random() / 2))
      : Math.round(Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** Math.min(this.attempts++, 6) * (1 + this.deps.random() / 2)));
    this.retry(connection, delay);
    this.publish();
  }

  private retry(connection: Connection, delay: number): void {
    this.cancelReconnect = this.deps.schedule(() => {
      this.cancelReconnect = null;
      if (this.connection !== connection) return;
      if (!this.awake()) return this.pause();
      // The socket was lost while the tab is hidden: the grace is over, whatever was left of it.
      if (!this.deps.visible()) {
        this.socket = "connecting";
        this.narrow();
        if (nothingWanted(this.wanted())) return this.pause();
      }
      this.connect();
    }, delay);
  }
}

let tab: MarketStreamHub | null = null;
let pace: PaceClock | null = browserPace;

/** The tab's hub; null outside a browser with WebSocket. */
export function tabMarketStream(): MarketStreamHub | null {
  if (typeof window === "undefined" || typeof WebSocket === "undefined") return null;
  if (tab) return tab;
  const schedule = (run: () => void, ms: number) => {
    const timer = window.setTimeout(run, ms);
    return () => window.clearTimeout(timer);
  };
  const timing = Math.random() < TIMING_SAMPLE_RATE
    ? createLiveTiming({
      now: Date.now,
      monotonic: () => performance.now(),
      schedule,
      afterPaint: (run) => afterTold(() => requestAnimationFrame(() => run())),
      visible: () => document.visibilityState === "visible",
      send: (path, body) => navigator.sendBeacon(path, body),
    })
    : null;
  return (tab = new MarketStreamHub({
    createSource: (url) => {
      const live = browserLiveSource(url, timing ? (socket) => timing.socket(socket) : undefined);
      if (timing) {
        // Both carry a top-level `timestamp_ms` and `provenance`, which is what
        // the recorder reads: `market` is a pool's trades and candles, `stats`
        // the coin's own numbers (price, market cap, holders, volume). On a
        // checkpoint that traded, the trade frame arrives first and takes the
        // throttle's slot, so `stats` is what gets timed on a quiet coin.
        //
        // `status` is not timed; a fence in it re-arms the skip. The relay
        // fences a pool on subscribe, on resume, when one is added to a live
        // socket, and on a refence, and in that same turn replays its ring and
        // re-sends the cached `stats` frame, both with their original
        // `timestamp_ms`. Only the fence marks them, so without this a tab that
        // opens a second coin reports the cached frame's age as latency. The
        // recorder reads the state, because `status` also carries the relay's
        // stale and fresh notices, which must not re-arm anything.
        //
        // This covers coin pages only. The relay sends `market` and `stats` to
        // a pool's subscribers, and Home subscribes with no pools, so a Home
        // tab still contributes nothing. Of the frames Home does get
        // (`prices`, `discovery`, `trade_cue`, `hint`) only `trade_cue` has a
        // top-level `timestamp_ms`; it would record `chain` and `paint` as it
        // stands, but only for coins with a tracked pool, so whether Home
        // should count those is a product call, not a gap here.
        //
        // It hears the socket itself: what the page is told waits for a paint.
        live.addEventListener("market", ({ data }) => timing.frame(data));
        live.addEventListener("stats", ({ data }) => timing.frame(data));
        live.addEventListener("status", ({ data }) => timing.fence(data));
        live.addEventListener("pong", ({ data }) => timing.pong(data));
      }
      return pace ? pacedSource(live, pace) : live;
    },
    schedule: (run, ms) => {
      let on = true;
      const cancel = schedule(() => {
        // What this waits for may have landed, and be waiting itself: hearing it can call this off.
        tellLanded();
        if (on) run();
      }, ms);
      return () => {
        on = false;
        cancel();
      };
    },
    defer: (run) => queueMicrotask(run),
    random: Math.random,
    connectivity: browserConnectivity,
    visible: () => document.visibilityState === "visible",
    onVisibilityChange: (listener) => {
      document.addEventListener("visibilitychange", listener);
      return () => document.removeEventListener("visibilitychange", listener);
    },
  }));
}

/**
 * Tests only: closes the tab's stream now, without the linger, and forgets the hub, so a later test in
 * the same file opens its own socket instead of reusing the one an earlier test left lingering. Without a `nextPace`
 * the page hears each frame as it lands.
 */
export function resetTabMarketStream(nextPace: PaceClock | null = browserPace): void {
  pace = nextPace;
  tab?.["close"](); // `close` stays private: nothing else may end the stream at once
  tab = null;
}

/** The lane format flags a `set` carries: each one the socket's hello offered, and only while it follows a lane. */
function laneFlags(connection: Connection, next: Topics): Record<string, true> {
  if (!next.homeLanes?.length) return {};
  return {
    ...(connection.homeLaneMetricsSupported ? { home_lane_metrics: true } : {}),
    ...(connection.homeLaneHolderBaselineSupported ? { home_lane_holder_baseline: true } : {}),
    ...(connection.homeLaneRecentVolumeSupported ? { home_lane_recent_volume: true } : {}),
    ...(connection.homeLaneRowStatsSupported ? { home_lane_row_stats: true } : {}),
    ...(connection.homeLaneTraderStatsSupported ? { home_lane_trader_stats: true } : {}),
  };
}
