import { ACTIVITY_HINT_STREAM_BUDGET } from "@blast/core/modules/backend-api/stream-budget.ts";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import { attestClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import { ingressAddress, type IngressTrust } from "@blast/core/lib/web-security/ingress.ts";
import { EVENT_CURSOR } from "@blast/core/modules/launchpad-contract/cursor.ts";
import {
  type LiveTicket,
  verifyLiveTicket,
} from "@blast/core/modules/launchpad-contract/live-ticket.ts";
import {
  displayPriceCoinSchema,
  MARKET_STREAM_BUDGET,
  MARKET_STREAM_PATH,
  marketStreamDiscovery,
  marketStreamHomeRank,
  marketStreamPools,
  marketStreamPresale,
  marketStreamPriceCoins,
} from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import {
  APP_HOME_COLUMNS,
  type AppHomeColumn,
} from "@blast/core/modules/social/contracts/app-home.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import type { HomeRankFeed } from "@blast/server/modules/launchpad-market/home-rank-feed.ts";
import type { HintSink } from "@blast/server/lib/hint-subscription.ts";
import { limitedPriceCoins } from "@blast/server/modules/launchpad-market/display-price-feed.ts";
import {
  trackedCuePools,
  trackedSwapCoins,
  type MarketSet,
  type MarketSubscription,
  type MarketSubscribeOptions,
} from "@blast/server/modules/launchpad-market/stream-relay.ts";
import type { Server, ServerWebSocket, WebSocketHandler } from "bun";
import type { TrustedSite } from "./contracts.ts";
import { randomUUID } from "node:crypto";

/**
 * The direct browser socket: `wss://<live host>/v1/socket`. Each message is one
 * SSE event block from the market relay. Admission and limits follow
 * docs/architecture/live-data-delivery.md ("Direct browser socket: security review").
 */
export const LIVE_SOCKET = Object.freeze({
  path: "/v1/socket",
  protocol: "blast-live.v1",
  ticketPrefix: "blast-ticket.",
  // Outer bound for browsers sharing a network, including clients rotating their cookie.
  // Covers 500 simultaneous tabs and three full reconnect waves in the same minute.
  network: Object.freeze({ sockets: 1_024, opensPerMinute: 2_000 }),
  // Scrolling a 50-row page and switching views can join rows, tapes and indexed pools.
  browser: Object.freeze({
    addedPoolsPerMinute: 192,
    setsPerMinute: 60,
    pools: 2 * MARKET_STREAM_BUDGET.maxSetPools,
    priceCoins: 2 * MARKET_STREAM_BUDGET.maxSetPriceCoins,
  }),
  // Per browser for scoped tickets, per address for legacy clients.
  perIp: Object.freeze({
    sockets: 8,
    opensPerMinute: 20,
    /** Two app Home tabs' shown rows (24 each); Home's rows are the same for everyone, so tabs share most. */
    pools: 48,
    /** Distinct price coins; Create's quote coins (`CREATE_QUOTE_TYPES`) do not count. */
    priceCoins: 40,
    /**
     * New upstream topics per address on this instance. Siblings share live topics. A reconnect
     * can resume paid rows on open and paid trade cues on the first cue-only join within a minute
     * of release. Later changes pay for every unheld addition, including re-adds.
     */
    addedPoolsPerMinute: 48,
  }),
  /**
   * One resume per subscribed pool, so a tab that reconnects with a cursor on every pool it held is
   * never refused. A browser resume replays the relay's in-memory ring, with no upstream call.
   */
  maxResumes: MARKET_STREAM_BUDGET.maxPoolsPerClient,
  /** Longest client frame per op, in characters. */
  maxClientMessage: Object.freeze({ ping: 128, set: 24_576 }),
  minPingIntervalMs: 1_000,
  setsPerMinute: 10,
  lifetimeMs: Object.freeze({ min: 30 * 60_000, max: 60 * 60_000 }),
  idleTimeoutSeconds: 60,
  maxPayloadBytes: 24_576,
  backpressureBytes: 256 * 1_024,
});

export const LIVE_CLOSE = Object.freeze({
  done: 1000,
  message: 1008,
  drain: 1012,
  query: 4400,
  ticket: 4401,
  slow: 4408,
  perIp: 4429,
  busy: 4503,
});

/**
 * KEYS: single-use ticket, scope sockets/opens, optionally network sockets/opens.
 * ARGV: TTL, socket ID, scope caps, lifetime, network caps. Check all limits
 * before burning the nonce or adding either membership. Redis owns the clock.
 */
const admitScript = redisScript(`
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local life = tonumber(ARGV[5])
local function full(i, limit)
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now)
  redis.call('ZREMRANGEBYSCORE', KEYS[i+1], '-inf', now - 60000)
  return redis.call('ZCARD', KEYS[i]) >= tonumber(ARGV[limit]) or redis.call('ZCARD', KEYS[i+1]) >= tonumber(ARGV[limit+1])
end
if full(2, 3) or (#KEYS == 5 and full(4, 6)) then return 2 end
if not redis.call('SET', KEYS[1], '1', 'NX', 'PX', ARGV[1]) then return 0 end
for i = 2, #KEYS, 2 do
  redis.call('ZADD', KEYS[i], now + life, ARGV[2])
  redis.call('PEXPIRE', KEYS[i], life)
  redis.call('ZADD', KEYS[i+1], now, ARGV[2])
  redis.call('PEXPIRE', KEYS[i+1], 60000)
end
return 1
`);
/** Hold a full shared network's departures across a failed removal batch. */
const REMOVAL = {
  retryMs: 2_000,
  idsPerKey: LIVE_SOCKET.network.sockets,
  keys: 4_096,
  batchKeys: 64,
} as const;
/** Room past the longest socket life before a leaked slot frees itself. */
const SOCKET_ENTRY_MS = LIVE_SOCKET.lifetimeMs.max + 5 * 60_000;
const MINUTE_MS = 60_000;
/** How long a refused `set` asks the browser to wait, by reason; `rate` and `churn` wait for their window. */
const SET_RETRY_MS = { per_ip: 60_000, busy: 5_000 } as const;

/** What the socket needs from the market relay. */
export type LiveRelay = Readonly<{
  /** A new socket fits the relay's tables. */
  admits(pools: readonly string[], priceCoins: readonly string[]): boolean;
  /** An open socket may add these pools and coins. */
  fits(
    pools: readonly string[],
    priceCoins: readonly string[],
    activity?: Pick<MarketSet, "tradeCues" | "swapCoin">,
  ): boolean;
  subscribe(
    request: Request,
    sink: HintSink,
    options: MarketSubscribeOptions,
  ): Response | MarketSubscription;
}>;

export type LiveSocketOptions = Readonly<{
  /** Hostname the socket is served on, for example `live.blast.fun`. */
  host: string;
  siteOrigin: string;
  gatewaySecret: string;
  namespace: string;
  /** Other trusted sites: a socket's Origin picks its site, its ticket origin and its namespace. */
  extraSites?: readonly TrustedSite[];
  /** The private-replay Redis: ticket nonces are burned here. */
  redis: RedisCommands;
  ingress: IngressTrust;
  relay: LiveRelay;
  /** Public rank remains in the publisher namespace and is exposed to selected trusted sites. */
  homeRank?: HomeRankFeed;
  homeRankSiteOrigins?: readonly string[];
  /** The relay serves the app Home lanes (`home_lanes` in a `set`); otherwise a request for them is ignored. */
  homeLanes?: boolean;
  /** Drain closes sockets at random moments within this window. */
  drainMs?: number;
  /** The clock for churn, let-go stamps and `set` rates; tests pass a fake one. */
  now?: () => number;
}>;

export type LiveSocketData = {
  ticket: string;
  /** The trusted site this socket's Origin matched. */
  site: TrustedSite;
  url: URL;
  rateKey: string;
  /** Original attested address when the signed ticket gives us a narrower browser scope. */
  networkKey?: string;
  /** This socket's member in the shared sets, once Redis admitted it. */
  id: string;
  admitted: boolean;
  closing: boolean;
  slow: boolean;
  lastPing: number;
  /** When this socket's recent `set`s arrived, oldest first. */
  sets: number[];
  /** This socket was refused `rate` in the current window; one more over-rate `set` closes it. */
  rateRefused: boolean;
  /** What the socket holds now; always matches the address tables. */
  pools: readonly string[];
  priceCoins: readonly string[];
  presale: string | null;
  discovery?: boolean;
  homeRank?: boolean;
  homeLanes?: readonly AppHomeColumn[];
  homeLaneMetrics?: boolean;
  homeLaneHolderBaseline?: boolean;
  homeLaneRecentVolume?: boolean;
  homeLaneRowStats?: boolean;
  homeLaneTraderStats?: boolean;
  tradeCues?: boolean;
  swapCoin?: string;
  /** The relay handle, once admitted: a `set` before it closes the socket. */
  relay?: MarketSubscription;
  /** The relay took this socket; its pools are let go however it closes. */
  streamed?: boolean;
  /** A rowless open can request its trade cues only after the handshake. */
  canResumeCues?: boolean;
  /** The first expansion can finish a page that did not fit the upgrade URL. */
  canExpand?: boolean;
  /** Only paid rows and trade cues can earn a reconnect stamp on release. */
  paid?: Set<string>;
  /** Pools this open reserved in the churn budget while Redis answers; cleared once, by close or settle. */
  reserved?: readonly string[];
  lifetime?: ReturnType<typeof setTimeout>;
};

type Socket = ServerWebSocket<LiveSocketData>;
/** Distinct pools and coins per IP guard this process's own tables, so they stay per instance. */
type Address = {
  sockets: number;
  /** Sockets the relay took: an open does not pay for their pools. */
  streams: Set<LiveSocketData>;
  pools: Map<string, number>;
  priceCoins: Map<string, number>;
};
type Query = Readonly<{
  request: Request;
  pools: readonly string[];
  priceCoins: readonly string[];
  presale: string | null;
  discovery?: boolean;
  homeRank?: boolean;
  resume: ReadonlyMap<string, string>;
}>;
type SetRefusal = "rate" | "per_ip" | "churn" | "busy";

const NO_STORE = { "Cache-Control": "private, no-store" };
const decoder = new TextDecoder();
/** One frame's bytes are shared by every subscriber; decode them once. */
const texts = new WeakMap<Uint8Array, string>();
const text = (chunk: Uint8Array) => {
  let value = texts.get(chunk);
  if (value === undefined) {
    texts.set(chunk, (value = decoder.decode(chunk)));
  }
  return value;
};

/** The market stream query plus `resume=<pool>~<cursor>`; `cursor` is refused. */
export function liveSocketQuery(url: URL): Query {
  const params = new URLSearchParams(url.search);
  const resumes = params.getAll("resume");
  params.delete("resume");
  if (params.has("cursor") || resumes.length > LIVE_SOCKET.maxResumes) {
    throw new Error("Invalid live query.");
  }
  const request = new Request(`https://live.internal${MARKET_STREAM_PATH}?${params}`);
  const pools = marketStreamPools(request);
  const priceCoins = marketStreamPriceCoins(request);
  const presale = marketStreamPresale(request);
  const resume = new Map<string, string>();
  for (const value of resumes) {
    const [pool = "", cursor = "", ...rest] = value.split("~");
    if (
      rest.length ||
      !POOL_KEY.test(pool) ||
      !EVENT_CURSOR.test(cursor) ||
      resume.has(pool) ||
      !pools.includes(pool)
    ) {
      throw new Error("Invalid live resume.");
    }
    resume.set(pool, cursor);
  }
  return {
    request,
    pools,
    priceCoins,
    presale,
    resume,
    ...(marketStreamDiscovery(request) ? { discovery: true } : {}),
    ...(marketStreamHomeRank(request) ? { homeRank: true } : {}),
  };
}

function liveSocketQueryForSite(url: URL, rankAllowed: boolean): Query {
  const query = liveSocketQuery(url);
  if (rankAllowed || !query.homeRank) {
    return query;
  }
  const allowed = new URL(url);
  allowed.searchParams.delete("home_rank");
  return liveSocketQuery(allowed);
}

/** The lanes held now that the next set keeps, in the held order. */
const lanesKept = (
  held: readonly AppHomeColumn[] | undefined,
  next: readonly AppHomeColumn[] | undefined,
) => {
  const kept = (held ?? []).filter((lane) => next?.includes(lane));
  return kept.length ? { homeLanes: kept } : {};
};
/** At most the three lanes, each once. */
const homeLaneList = (value: unknown): value is AppHomeColumn[] =>
  Array.isArray(value) &&
  value.length <= APP_HOME_COLUMNS.length &&
  new Set(value).size === value.length &&
  value.every((lane) => APP_HOME_COLUMNS.includes(lane));
const sameLanes = (
  a: readonly AppHomeColumn[] | undefined,
  b: readonly AppHomeColumn[] | undefined,
) => (a ?? []).join() === (b ?? []).join();

const SET_KEYS = ["op", "seq", "pools", "price_coins", "presale"].sort().join();
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** The optional `set` fields: each, when present, has its type. */
const optionalFlagsValid = (frame: Record<string, unknown>) =>
  (!("discovery" in frame) || typeof frame.discovery === "boolean") &&
  (!("home_rank" in frame) || typeof frame.home_rank === "boolean") &&
  (!("home_lanes" in frame) || homeLaneList(frame.home_lanes)) &&
  (!("home_lane_metrics" in frame) || typeof frame.home_lane_metrics === "boolean") &&
  (!("home_lane_holder_baseline" in frame) ||
    typeof frame.home_lane_holder_baseline === "boolean") &&
  (!("home_lane_recent_volume" in frame) || typeof frame.home_lane_recent_volume === "boolean") &&
  (!("home_lane_row_stats" in frame) || typeof frame.home_lane_row_stats === "boolean") &&
  (!("home_lane_trader_stats" in frame) || typeof frame.home_lane_trader_stats === "boolean") &&
  (!("trade_cues" in frame) || typeof frame.trade_cues === "boolean");

function laneFeatures(
  lanes: MarketSet["homeLanes"],
  features: Readonly<{
    homeLaneMetrics?: unknown;
    homeLaneHolderBaseline?: unknown;
    homeLaneRecentVolume?: unknown;
    homeLaneRowStats?: unknown;
    homeLaneTraderStats?: unknown;
  }>,
): Pick<
  MarketSet,
  | "homeLanes"
  | "homeLaneMetrics"
  | "homeLaneHolderBaseline"
  | "homeLaneRecentVolume"
  | "homeLaneRowStats"
  | "homeLaneTraderStats"
> {
  if (!lanes?.length) {
    return {};
  }
  return {
    homeLanes: lanes,
    ...(features.homeLaneMetrics === true && { homeLaneMetrics: true }),
    ...(features.homeLaneHolderBaseline === true && { homeLaneHolderBaseline: true }),
    ...(features.homeLaneRecentVolume === true && { homeLaneRecentVolume: true }),
    ...(features.homeLaneRowStats === true && { homeLaneRowStats: true }),
    ...(features.homeLaneTraderStats === true && { homeLaneTraderStats: true }),
  };
}

/**
 * A client `set`: the whole wanted set, checked by the same parsers as the URL so the rules
 * cannot drift. `activity` stays as the socket opened. Throws on anything else.
 */
export function liveSetMessage(
  frame: Record<string, unknown>,
  wide = false,
): { seq: number } & MarketSet {
  const {
    discovery,
    home_rank: homeRank,
    home_lanes: homeLanes,
    home_lane_metrics: homeLaneMetrics,
    home_lane_holder_baseline: homeLaneHolderBaseline,
    home_lane_recent_volume: homeLaneRecentVolume,
    home_lane_row_stats: homeLaneRowStats,
    home_lane_trader_stats: homeLaneTraderStats,
    trade_cues: tradeCues,
    swap_coin: swapCoin,
    ...required
  } = frame;
  const { seq, pools, price_coins: coins, presale } = required;
  const keys = Object.keys(required).sort().join();
  if (
    keys !== SET_KEYS ||
    !optionalFlagsValid(frame) ||
    !Number.isSafeInteger(seq) ||
    !strings(pools) ||
    !strings(coins) ||
    (presale !== null && typeof presale !== "string")
  ) {
    throw new Error("Invalid live set.");
  }
  const parsedSwapCoin = displayPriceCoinSchema.optional().safeParse(swapCoin ?? undefined);
  if (
    !parsedSwapCoin.success ||
    (parsedSwapCoin.data !== undefined && !indexedPoolCoin(parsedSwapCoin.data))
  ) {
    throw new Error("Invalid live swap coin.");
  }
  const params = new URLSearchParams({ activity: "true" });
  for (const pool of pools) {
    params.append("pool", pool);
  }
  for (const coin of coins) {
    params.append("price_coin", coin);
  }
  if (presale !== null) {
    params.set("presale", presale);
  }
  const request = new Request(`https://live.internal${MARKET_STREAM_PATH}?${params}`);
  return {
    seq: seq as number,
    pools: marketStreamPools(request, wide),
    priceCoins: marketStreamPriceCoins(request, wide),
    presale: marketStreamPresale(request),
    ...(discovery === true ? { discovery: true } : {}),
    ...(homeRank === true ? { homeRank: true } : {}),
    ...laneFeatures(homeLaneList(homeLanes) ? homeLanes : undefined, {
      homeLaneMetrics,
      homeLaneHolderBaseline,
      homeLaneRecentVolume,
      homeLaneRowStats,
      homeLaneTraderStats,
    }),
    ...(tradeCues === true ? { tradeCues: true } : {}),
    ...(parsedSwapCoin.data === undefined ? {} : { swapCoin: parsedSwapCoin.data }),
  };
}

/** Row pools and indexed trade cues can resume. A standalone trade tape always pays. */
const creditTopics = (set: Pick<MarketSet, "pools" | "priceCoins" | "tradeCues">) =>
  new Set([
    ...set.pools,
    ...trackedCuePools(set.priceCoins, set.tradeCues),
    ...trackedSwapCoins(set.priceCoins, { tradeCues: set.tradeCues }).map(
      (coin) => `coin_swaps:${coin}`,
    ),
  ]);

const poolTopics = (set: Pick<MarketSet, "pools" | "priceCoins" | "tradeCues" | "swapCoin">) => {
  const topics = creditTopics(set);
  if (set.swapCoin) {
    topics.add(`coin_swaps:${set.swapCoin}`);
  }
  return topics;
};

export function createLiveSocket(options: LiveSocketOptions) {
  const sockets = new Set<Socket>();
  const waiting = new Map<Socket, LiveTicket>();
  // Only one pending claim per signed nonce on this process. Redis still enforces
  // single use across instances, including after this in-flight entry is released.
  const pendingNonces = new Set<string>();
  let admitting = 0;
  const addresses = new Map<string, Address>();
  let draining = false;
  const clock = options.now ?? Date.now;
  // Socket ids to remove from the shared per-IP sets, by key. A failed removal is
  // retried, so a Redis stall or a burst of closes never leaves a phantom slot.
  const removals = new Map<string, Set<string>>();
  let flushing: Promise<void> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const rankOrigins = new Set(options.homeRankSiteOrigins ?? [options.siteOrigin]);
  const siteRank = (site: TrustedSite) =>
    rankOrigins.has(site.siteOrigin) ? options.homeRank : undefined;
  const sites: readonly TrustedSite[] = [
    { siteOrigin: options.siteOrigin, namespace: options.namespace },
    ...(options.extraSites ?? []),
  ];
  // When each address paid for a pool (added by an open or a `set`) in the last minute, oldest first.
  // Kept apart from `addresses` so closing every socket and reopening does not reset the window.
  const churn = new Map<string, number[]>();
  // Paid topics released in the last minute, grouped by address.
  const letGo = new Map<string, Map<string, number>>();
  // Pools opens wait to pay for while Redis answers, by how many opens wait: counted once against the
  // budget so parallel opens cannot both pass, then dropped once each settles and charged if it streams.
  const pending = new Map<string, Map<string, number>>();
  let churnSweptAt = 0;
  const recent = (times: number[], now: number) => {
    while (times.length && times[0]! <= now - MINUTE_MS) {
      times.shift();
    }
    return times;
  };
  const sweepLetGo = (now: number) => {
    for (const [key, pools] of letGo) {
      for (const [pool, at] of pools) {
        if (at <= now - MINUTE_MS) {
          pools.delete(pool);
        }
      }
      if (!pools.size) {
        letGo.delete(key);
      }
    }
  };
  const addedPools = (rateKey: string, now: number) => {
    if (now - churnSweptAt >= MINUTE_MS) {
      churnSweptAt = now;
      for (const [key, times] of churn) {
        if (!recent(times, now).length) {
          churn.delete(key);
        }
      }
      sweepLetGo(now);
    }
    let times = churn.get(rateKey);
    if (!times) {
      churn.set(rateKey, (times = []));
    }
    return recent(times, now);
  };

  const reserve = (rateKey: string, pools: readonly string[], step: 1 | -1) => {
    let table = pending.get(rateKey);
    if (!table) {
      pending.set(rateKey, (table = new Map()));
    }
    count(table, pools, step);
    if (!table.size) {
      pending.delete(rateKey);
    }
  };
  /**
   * Payments this minute, plus the distinct pools still to pay: pending pools an open would still pay
   * for (`joinsOf`: not streamed by a sibling since, nor let go of lately), and `joins`.
   */
  const churnUsed = (rateKey: string, now: number, joins: readonly string[]) =>
    addedPools(rateKey, now).length +
    new Set([...joinsOf(rateKey, [...(pending.get(rateKey)?.keys() ?? [])]), ...joins]).size;
  /** Charges new topics to the address's minute; resumable topics go in `paid`. */
  const charge = (data: LiveSocketData, joins: readonly string[], now: number) => {
    addedPools(data.rateKey, now).push(...joins.map(() => now));
    const held = creditTopics(data);
    for (const pool of joins) {
      if (held.has(pool)) {
        data.paid?.add(pool);
      }
    }
  };
  /** When `over` entries free: past the charged ones, the rest is an open's reservation, which settles in seconds. */
  const churnRetryMs = (rateKey: string, over: number, now: number) => {
    const charged = addedPools(rateKey, now)[over - 1];
    return charged === undefined ? SET_RETRY_MS.busy : charged + MINUTE_MS - now;
  };

  /**
   * Stamps the pools this socket paid for. A pool it rejoined free never writes or renews a stamp, so
   * once the paid stamp is a minute old the next open pays for it again.
   */
  const letPoolsGo = (rateKey: string, pools: readonly string[], paid?: ReadonlySet<string>) => {
    const stamped = pools.filter((pool) => paid?.has(pool));
    if (!stamped.length) {
      return;
    }
    let table = letGo.get(rateKey);
    if (!table) {
      letGo.set(rateKey, (table = new Map()));
    }
    const now = clock();
    for (const pool of stamped) {
      table.set(pool, now);
    }
  };
  /** Pools no streaming socket of the address holds now, as pools, cue pools or tape topics: what a `set` or open pays for. */
  const unheld = (rateKey: string, pools: readonly string[]) => {
    const held = new Set(
      [...(addresses.get(rateKey)?.streams ?? [])].flatMap((other) => [...poolTopics(other)]),
    );
    return pools.filter((pool) => !held.has(pool));
  };
  /** Frees an open's churn reservation; safe to call twice, so both close and settle call it. */
  const unreserve = (data: LiveSocketData) => {
    if (data.reserved) {
      reserve(data.rateKey, data.reserved, -1);
      data.reserved = undefined;
    }
  };
  /** The pools an open would pay for: unheld, and not let go of by a paying socket within the minute. */
  const joinsOf = (rateKey: string, pools: readonly string[]) => {
    const recentlyHeld = letGo.get(rateKey);
    const since = clock() - MINUTE_MS;
    return unheld(rateKey, pools).filter((pool) => !((recentlyHeld?.get(pool) ?? since) > since));
  };

  const ipKey = (data: LiveSocketData, kind: "sockets" | "opens") =>
    `${data.site.namespace}:live-ip:${kind}:${data.rateKey}`;
  const networkKey = (data: LiveSocketData, kind: "sockets" | "opens") =>
    `${data.site.namespace}:live-network:${kind}:${data.networkKey}`;
  const address = (key: string) => {
    let entry = addresses.get(key);
    if (!entry) {
      addresses.set(
        key,
        (entry = { sockets: 0, streams: new Set(), pools: new Map(), priceCoins: new Map() }),
      );
    }
    return entry;
  };

  const count = (table: Map<string, number>, keys: readonly string[], step: 1 | -1) => {
    for (const key of keys) {
      const next = (table.get(key) ?? 0) + step;
      if (next > 0) {
        table.set(key, next);
      } else {
        table.delete(key);
      }
    }
  };
  const distinct = (table: Map<string, number>, keys: readonly string[]) =>
    new Set([...table.keys(), ...keys]).size;

  /** Send queued removals in batches; a failed batch waits for the retry timer. */
  async function sendRemovals() {
    while (removals.size) {
      const batch = [...removals].slice(0, REMOVAL.batchKeys);
      for (const [key] of batch) {
        removals.delete(key);
      }
      const results = await Promise.allSettled(
        batch.map(async ([key, ids]) => options.redis.execute(["ZREM", key, ...ids])),
      );
      const failed = batch.filter((_, index) => results[index]!.status === "rejected");
      for (const [key, ids] of failed) {
        forget(key, ...ids);
      }
      if (failed.length) {
        if (!retry && !stopped) {
          retry = setTimeout(() => {
            retry = undefined;
            void flush();
          }, REMOVAL.retryMs);
          retry.unref();
        }
        return;
      }
    }
  }

  const flush = (): Promise<void> =>
    (flushing ??= sendRemovals().finally(() => {
      flushing = undefined;
    }));

  // Bounded while Redis is down: anything dropped frees itself when its entry expires.
  function forget(key: string, ...ids: readonly string[]) {
    let set = removals.get(key);
    if (!set) {
      if (removals.size >= REMOVAL.keys) {
        return;
      }
      removals.set(key, (set = new Set()));
    }
    for (const id of ids) {
      set.add(id);
      if (set.size > REMOVAL.idsPerKey) {
        set.delete(set.values().next().value!);
      }
    }
  }

  const unclaim = (data: LiveSocketData) => {
    forget(ipKey(data, "sockets"), data.id);
    if (data.networkKey) {
      forget(networkKey(data, "sockets"), data.id);
    }
    // While a failed batch waits for its retry, a close only queues: each close during a Redis outage
    // must not send every queued removal again. The shutdown drain flushes regardless.
    if (!retry) {
      void flush();
    }
  };

  const release = (ws: Socket) => {
    const data = ws.data;
    // A socket closed while Redis answers frees its reservation now, not when the claim settles.
    unreserve(data);
    const queued = waiting.get(ws);
    if (queued) {
      waiting.delete(ws);
      pendingNonces.delete(queued.nonce);
    }
    if (!sockets.delete(ws)) {
      return;
    }
    clearTimeout(data.lifetime);
    const relay = data.relay;
    data.relay = undefined;
    relay?.stop();
    if (data.admitted) {
      const entry = address(data.rateKey);
      count(entry.pools, data.pools, -1);
      count(entry.priceCoins, data.priceCoins, -1);
      entry.streams.delete(data);
      if (data.streamed) {
        // Only a socket that streamed, however it closed: a refused open's pools stay unpaid, so new.
        letPoolsGo(data.rateKey, [...creditTopics(data)], data.paid);
      }
      if (--entry.sockets === 0) {
        addresses.delete(data.rateKey);
      }
    }
    if (data.id) {
      unclaim(data);
    }
  };
  const shut = (ws: Socket, code: number, limit?: "subscriptions" | "churn" | "connections") => {
    if (ws.data.closing) {
      return;
    }
    ws.data.closing = true;
    release(ws);
    observeMetric("live.socket.close", { code, ...(limit ? { limit } : {}) });
    // Render's edge delivers custom close codes as 1005: the last frame names the code for the browser.
    ws.send(`event: close\ndata: {"code":${code}}\n\n`);
    ws.close(code);
  };

  const sink = (ws: Socket): HintSink => ({
    send(chunk) {
      if (ws.data.closing) {
        return false;
      }
      if (ws.send(text(chunk)) === 0) {
        return false;
      }
      if (ws.getBufferedAmount() > MARKET_STREAM_BUDGET.queueBytesPerClient) {
        ws.data.slow = true;
        return false;
      }
      return true;
    },
    close() {
      ws.data.relay = undefined;
      shut(ws, ws.data.slow ? LIVE_CLOSE.slow : LIVE_CLOSE.done);
    },
  });

  /** This instance's tables: distinct pools and coins for one address. */
  const crowded = (
    data: LiveSocketData,
    pools: readonly string[],
    priceCoins: readonly string[],
  ) => {
    const entry = addresses.get(data.rateKey);
    const limits = data.networkKey ? LIVE_SOCKET.browser : LIVE_SOCKET.perIp;
    return (
      !!entry &&
      (distinct(entry.pools, pools) > limits.pools ||
        new Set(limitedPriceCoins([...entry.priceCoins.keys(), ...priceCoins])).size >
          limits.priceCoins)
    );
  };
  const setBudget = (data: LiveSocketData) =>
    (data.networkKey ? LIVE_SOCKET.browser : LIVE_SOCKET).setsPerMinute;
  const topicBudget = (data: LiveSocketData) =>
    (data.networkKey ? LIVE_SOCKET.browser : LIVE_SOCKET.perIp).addedPoolsPerMinute;
  const joinsForSet = (data: LiveSocketData, kept: MarketSet, next: MarketSet) => {
    const keptPoolTopics = poolTopics(kept);
    const nextPoolTopics = poolTopics(next);
    // Home requests lanes first. Its first trade-cue subscription completes the rowless open.
    // Once a socket joins any upstream topics, switching away and back pays as usual.
    const resumeCues = data.canResumeCues && next.tradeCues && !next.pools.length && !next.swapCoin;
    const additions = [...nextPoolTopics].filter((topic) => !keptPoolTopics.has(topic));
    const expanding =
      data.canExpand &&
      kept.pools.length === MARKET_STREAM_BUDGET.maxPoolsPerClient &&
      next.pools.length > kept.pools.length &&
      !next.swapCoin;
    return resumeCues || expanding
      ? joinsOf(data.rateKey, additions)
      : unheld(data.rateKey, additions);
  };
  /** Moves this socket's share of the address tables from what it holds to `next`. */
  const take = (data: LiveSocketData, next: MarketSet) => {
    const entry = address(data.rateKey);
    count(entry.pools, data.pools, -1);
    count(entry.priceCoins, data.priceCoins, -1);
    // Stamp only topics the socket has stopped holding as rows or cues.
    const nextHeld = creditTopics(next);
    const dropped = [...creditTopics(data)].filter((pool) => !nextHeld.has(pool));
    letPoolsGo(data.rateKey, dropped, data.paid);
    for (const pool of dropped) {
      data.paid?.delete(pool);
    }
    count(entry.pools, next.pools, 1);
    count(entry.priceCoins, next.priceCoins, 1);
    // Removals and additions apply in separate steps. A lane or cue change
    // alone does not consume the first expansion of the upgrade URL.
    if (data.pools.length !== next.pools.length) {
      data.canExpand = false;
    }
    data.pools = next.pools;
    data.priceCoins = next.priceCoins;
    data.presale = next.presale;
    data.discovery = next.discovery;
    data.homeRank = next.homeRank;
    data.homeLanes = next.homeLanes;
    data.homeLaneMetrics = next.homeLaneMetrics;
    data.homeLaneHolderBaseline = next.homeLaneHolderBaseline;
    data.homeLaneRecentVolume = next.homeLaneRecentVolume;
    data.homeLaneRowStats = next.homeLaneRowStats;
    data.homeLaneTraderStats = next.homeLaneTraderStats;
    data.tradeCues = next.tradeCues;
    data.swapCoin = next.swapCoin;
    if (nextHeld.size || next.swapCoin) {
      data.canResumeCues = false;
    }
  };

  /** Removes stale topics first so refused additions cannot leave the old page subscribed. */
  function dropUnwanted(
    data: LiveSocketData,
    relay: MarketSubscription,
    next: MarketSet,
  ): MarketSet {
    const lanes = lanesKept(data.homeLanes, next.homeLanes);
    const kept: MarketSet = {
      pools: data.pools.filter((pool) => next.pools.includes(pool)),
      priceCoins: data.priceCoins.filter((coin) => next.priceCoins.includes(coin)),
      presale: next.presale === data.presale ? data.presale : null,
      ...(next.discovery && data.discovery ? { discovery: true } : {}),
      ...(next.homeRank && data.homeRank ? { homeRank: true } : {}),
      ...laneFeatures(lanes.homeLanes, data),
      ...(next.tradeCues && data.tradeCues ? { tradeCues: true } : {}),
      ...(next.swapCoin && next.swapCoin === data.swapCoin ? { swapCoin: next.swapCoin } : {}),
    };
    if (
      kept.pools.length !== data.pools.length ||
      kept.priceCoins.length !== data.priceCoins.length ||
      kept.presale !== data.presale ||
      kept.discovery !== data.discovery ||
      kept.homeRank !== data.homeRank ||
      !sameLanes(kept.homeLanes, data.homeLanes) ||
      kept.tradeCues !== data.tradeCues ||
      kept.swapCoin !== data.swapCoin
    ) {
      take(data, kept);
      relay.set(kept);
    }
    return kept;
  }

  const hold = (data: LiveSocketData, query: Query) => {
    data.admitted = true;
    address(data.rateKey).sockets++;
    take(data, query);
  };
  /** The fleet-wide part, in one Redis step: null admits, otherwise the close code. */
  const claim = async (data: LiveSocketData, ticket: { nonce: string; expiresAtMs: number }) => {
    // Set before the call: a close while Redis answers still removes the entry.
    data.id = randomUUID();
    let result: unknown;
    try {
      result = await admitScript(
        options.redis,
        [
          `${data.site.namespace}:live-ticket:${ticket.nonce}`,
          ipKey(data, "sockets"),
          ipKey(data, "opens"),
          ...(data.networkKey ? [networkKey(data, "sockets"), networkKey(data, "opens")] : []),
        ],
        [
          String(Math.max(1, ticket.expiresAtMs - Date.now())),
          data.id,
          String(LIVE_SOCKET.perIp.sockets),
          String(LIVE_SOCKET.perIp.opensPerMinute),
          String(SOCKET_ENTRY_MS),
          String(LIVE_SOCKET.network.sockets),
          String(LIVE_SOCKET.network.opensPerMinute),
        ],
      );
    } catch {
      // A deadline can fire after the script ran: remove the entry it may have added.
      unclaim(data);
      data.id = "";
      return LIVE_CLOSE.busy;
    }
    if (result === 1) {
      return null;
    }
    // Both refusals happen before the add: nothing to remove.
    data.id = "";
    return result === 2 ? LIVE_CLOSE.perIp : LIVE_CLOSE.ticket;
  };

  async function admit(ws: Socket, ticket: LiveTicket) {
    const data = ws.data;
    if (ticket.expiresAtMs <= Date.now()) {
      return shut(ws, LIVE_CLOSE.ticket);
    }
    if (ticket.browser) {
      data.networkKey = data.rateKey;
      data.rateKey = `browser-${ticket.browser}`;
    }
    let query: Query;
    try {
      query = liveSocketQueryForSite(data.url, Boolean(siteRank(data.site)));
    } catch {
      return shut(ws, LIVE_CLOSE.query);
    }
    if (crowded(data, query.pools, query.priceCoins)) {
      return shut(ws, LIVE_CLOSE.perIp, "subscriptions");
    }
    if (draining || !options.relay.admits(query.pools, query.priceCoins)) {
      return shut(ws, LIVE_CLOSE.busy);
    }
    // The open's new pools share the `set` churn budget (`joinsOf`), so only many fresh opens of new
    // pools are refused. Reserved while Redis answers, so parallel opens cannot both pass the edge.
    const reserving = joinsOf(data.rateKey, query.pools);
    if (churnUsed(data.rateKey, clock(), reserving) > topicBudget(data)) {
      return shut(ws, LIVE_CLOSE.perIp, "churn");
    }
    let refused: number | null;
    try {
      reserve(data.rateKey, reserving, 1);
      data.reserved = reserving;
      // Hold this address's pools and coins while Redis answers, so parallel opens cannot overrun them.
      hold(data, query);
      refused = await claim(data, ticket);
    } finally {
      unreserve(data);
    }
    if (refused) {
      return shut(ws, refused, refused === LIVE_CLOSE.perIp ? "connections" : undefined);
    }
    if (data.closing) {
      // The removal sent at close can reach Redis before the add (NOSCRIPT falls back to EVAL).
      return unclaim(data);
    }
    // Another open may have filled the shared tables while Redis answered; nothing awaits from here.
    if (!options.relay.fits(query.pools, query.priceCoins)) {
      return shut(ws, LIVE_CLOSE.busy);
    }
    // Counted again: a parallel open may have started streaming these pools, or been refused.
    const now = clock();
    const joins = joinsOf(data.rateKey, query.pools);
    if (churnUsed(data.rateKey, now, joins) > topicBudget(data)) {
      return shut(ws, LIVE_CLOSE.perIp, "churn");
    }
    stream(ws, query, joins, now);
  }

  /** Hands an admitted socket to the relay; charges its new pools only once the relay takes it. */
  function stream(ws: Socket, query: Query, joins: readonly string[], now: number) {
    const data = ws.data;
    const result = options.relay.subscribe(query.request, sink(ws), {
      resume: query.resume,
      homeRank: siteRank(data.site),
      wideSets: Boolean(data.networkKey),
    });
    if (result instanceof Response) {
      if (!data.closing) {
        shut(ws, result.status === 400 ? LIVE_CLOSE.query : LIVE_CLOSE.busy);
      }
      return;
    }
    if (data.closing) {
      return result.stop();
    }
    data.relay = result;
    data.streamed = true;
    data.canResumeCues = !data.pools.length;
    data.canExpand =
      Boolean(data.networkKey) && data.pools.length === MARKET_STREAM_BUDGET.maxPoolsPerClient;
    data.paid = new Set();
    charge(data, joins, now);
    address(data.rateKey).streams.add(data);
    const { min, max } = LIVE_SOCKET.lifetimeMs;
    data.lifetime = setTimeout(
      () => shut(ws, LIVE_CLOSE.done),
      min + Math.floor(Math.random() * (max - min)),
    );
  }

  /**
   * A `set`: the whole wanted set on an open socket. Removals always apply; additions are all or
   * nothing. Checks, in order: frame, state, per-socket rate, removals, per-IP pools and coins,
   * per-IP added-pool churn, then the relay's shared tables. The answer goes out before the relay
   * joins added pools, so it precedes their catch-up. No Redis: a `set` opens nothing.
   */
  function changeSet(ws: Socket, frame: Record<string, unknown>, now: number) {
    const data = ws.data;
    let seq: number;
    let next: MarketSet;
    try {
      ({ seq, ...next } = liveSetMessage(frame, Boolean(data.networkKey)));
      if (next.homeRank && !siteRank(data.site)) {
        next = { ...next, homeRank: undefined };
      }
      if (next.homeLanes && !options.homeLanes) {
        next = {
          ...next,
          homeLanes: undefined,
          homeLaneMetrics: undefined,
          homeLaneHolderBaseline: undefined,
          homeLaneRecentVolume: undefined,
          homeLaneRowStats: undefined,
          homeLaneTraderStats: undefined,
        };
      }
    } catch {
      return shut(ws, LIVE_CLOSE.message);
    }
    const relay = data.relay;
    if (!relay || data.closing) {
      return shut(ws, LIVE_CLOSE.message);
    }
    const answer = (refusal?: SetRefusal, retryMs?: number) => {
      ws.send(
        `event: set\ndata: ${JSON.stringify({
          seq,
          ok: !refusal,
          ...(refusal ? { reason: refusal, retry_ms: retryMs } : {}),
          held: {
            pools: data.pools,
            price_coins: data.priceCoins,
            presale: data.presale,
            ...(data.discovery ? { discovery: true } : {}),
            ...(data.homeRank ? { home_rank: true } : {}),
            ...(data.homeLanes?.length ? { home_lanes: data.homeLanes } : {}),
            ...(data.tradeCues ? { trade_cues: true } : {}),
            ...(data.swapCoin ? { swap_coin: data.swapCoin } : {}),
          },
        })}\n\n`,
      );
    };
    if (draining) {
      return answer("busy", SET_RETRY_MS.busy);
    }
    const sets = recent(data.sets, now);
    if (sets.length >= setBudget(data)) {
      if (data.rateRefused) {
        return shut(ws, LIVE_CLOSE.message);
      }
      data.rateRefused = true;
      return answer("rate", sets[0]! + MINUTE_MS - now);
    }
    data.rateRefused = false;
    sets.push(now);

    const kept = dropUnwanted(data, relay, next);
    if (data.closing) {
      return;
    }
    const pools = next.pools.filter((pool) => !kept.pools.includes(pool));
    const coins = next.priceCoins.filter((coin) => !kept.priceCoins.includes(coin));
    if (crowded(data, pools, coins)) {
      return answer("per_ip", SET_RETRY_MS.per_ip);
    }
    const poolJoins = joinsForSet(data, kept, next);
    const over = churnUsed(data.rateKey, now, poolJoins) - topicBudget(data);
    if (over > 0) {
      return answer("churn", churnRetryMs(data.rateKey, over, now));
    }
    if (!options.relay.fits(pools, next.tradeCues ? next.priceCoins : coins, next)) {
      return answer("busy", SET_RETRY_MS.busy);
    }
    take(data, next);
    charge(data, poolJoins, now);
    answer();
    relay.set(next);
  }

  // Small batches keep fan-out from starving Redis replies during a burst.
  // Leave room under the 128-command ceiling for up to 64 concurrent removals.
  // Only verified tickets enter the queue. Recheck expiry on dequeue.
  function startAdmission(ws: Socket, ticket: LiveTicket) {
    admitting++;
    void admit(ws, ticket)
      .catch(() => shut(ws, LIVE_CLOSE.busy))
      .finally(() => {
        pendingNonces.delete(ticket.nonce);
        admitting--;
        const next = waiting.entries().next().value;
        if (next && !draining) {
          waiting.delete(next[0]);
          startAdmission(next[0], next[1]);
        }
      });
  }

  const websocket: WebSocketHandler<LiveSocketData> = {
    idleTimeout: LIVE_SOCKET.idleTimeoutSeconds,
    sendPings: true,
    maxPayloadLength: LIVE_SOCKET.maxPayloadBytes,
    backpressureLimit: LIVE_SOCKET.backpressureBytes,
    closeOnBackpressureLimit: true,
    perMessageDeflate: false,
    open(ws) {
      sockets.add(ws);
      const ticket = verifyLiveTicket(
        options.gatewaySecret,
        ws.data.ticket,
        ws.data.site.siteOrigin,
      );
      ws.data.ticket = "";
      if (!ticket || pendingNonces.has(ticket.nonce)) {
        return shut(ws, LIVE_CLOSE.ticket);
      }
      if (waiting.size >= ACTIVITY_HINT_STREAM_BUDGET.maxClients) {
        return shut(ws, LIVE_CLOSE.busy);
      }
      pendingNonces.add(ticket.nonce);
      if (admitting < 16) {
        startAdmission(ws, ticket);
      } else {
        waiting.set(ws, ticket);
      }
    },
    message(ws, message) {
      const now = clock();
      if (typeof message !== "string" || message.length > LIVE_SOCKET.maxClientMessage.set) {
        return shut(ws, LIVE_CLOSE.message);
      }
      let frame: unknown;
      try {
        frame = JSON.parse(message);
      } catch {
        return shut(ws, LIVE_CLOSE.message);
      }
      if (!frame || typeof frame !== "object" || Array.isArray(frame)) {
        return shut(ws, LIVE_CLOSE.message);
      }
      const fields = frame as Record<string, unknown>;
      if (fields.op === "set") {
        return changeSet(ws, fields, now);
      }
      const { op, t, ...rest } = fields;
      if (
        op !== "ping" ||
        message.length > LIVE_SOCKET.maxClientMessage.ping ||
        now - ws.data.lastPing < LIVE_SOCKET.minPingIntervalMs ||
        !Number.isSafeInteger(t) ||
        Object.keys(rest).length
      ) {
        return shut(ws, LIVE_CLOSE.message);
      }
      ws.data.lastPing = now;
      ws.send(`event: pong\ndata: ${JSON.stringify({ t, server_ms: Date.now() })}\n\n`);
    },
    close(ws) {
      ws.data.closing = true;
      release(ws);
    },
  };

  return {
    websocket,
    /** A Response refuses before upgrade; undefined means Bun owns the socket now. */
    upgrade(
      request: Request,
      server: Server<LiveSocketData>,
      peer: string | null,
    ): Response | undefined {
      const forbidden = () => new Response(null, { status: 403, headers: NO_STORE });
      let host: string;
      try {
        host = new URL(`http://${request.headers.get("host") ?? ""}`).hostname;
      } catch {
        return forbidden();
      }
      const site = sites.find(({ siteOrigin }) => siteOrigin === request.headers.get("origin"));
      if (host !== options.host || !site) {
        return forbidden();
      }
      const offered = (request.headers.get("sec-websocket-protocol") ?? "")
        .split(",")
        .map((value) => value.trim());
      if (!offered.includes(LIVE_SOCKET.protocol)) {
        return forbidden();
      }
      const client = attestClientAddress(ingressAddress(request, peer, options.ingress));
      if (!client) {
        // Shows which proxy peers (their /24 or /64) and header shapes arrive, never a client address.
        observeMetric("live.socket.refused", {
          cause: "client-address",
          ingress: options.ingress.mode,
          peer_prefix: peer?.includes(".")
            ? peer.split(".").slice(0, 3).join(".")
            : (peer?.split(":").slice(0, 4).join(":") ?? null),
          forwarded_entries: request.headers.get("x-forwarded-for")?.split(",").length ?? 0,
        });
        return forbidden();
      }
      if (draining) {
        return new Response(null, { status: 503, headers: { ...NO_STORE, "Retry-After": "5" } });
      }
      const tickets = offered.filter((value) => value.startsWith(LIVE_SOCKET.ticketPrefix));
      const data: LiveSocketData = {
        ticket: tickets.length === 1 ? tickets[0]!.slice(LIVE_SOCKET.ticketPrefix.length) : "",
        site,
        url: new URL(request.url),
        rateKey: client.rateKey,
        id: "",
        admitted: false,
        closing: false,
        slow: false,
        lastPing: 0,
        sets: [],
        rateRefused: false,
        pools: [],
        priceCoins: [],
        presale: null,
      };
      // Echo only the protocol name, never the ticket entry.
      return server.upgrade(request, {
        headers: { "Sec-WebSocket-Protocol": LIVE_SOCKET.protocol },
        data,
      })
        ? undefined
        : new Response(null, { status: 426, headers: NO_STORE });
    },
    stats: () => ({ sockets: sockets.size, addresses: addresses.size, pending: pending.size }),
    /** Close every socket with 1012 at a random moment within the drain window. */
    drain(): Promise<void> {
      draining = true;
      const window = options.drainMs ?? 0;
      return Promise.all(
        [...sockets].map(
          (ws) =>
            new Promise<void>((resolve) =>
              setTimeout(
                () => {
                  shut(ws, LIVE_CLOSE.drain);
                  resolve();
                },
                Math.floor(Math.random() * window),
              ),
            ),
        ),
      )
        .then(() => {
          clearTimeout(retry);
          retry = undefined;
          return flush();
        })
        .then(() => (removals.size ? flush() : undefined))
        .finally(() => {
          stopped = true;
          clearTimeout(retry);
        });
    },
  };
}

export type LiveSocket = ReturnType<typeof createLiveSocket>;
