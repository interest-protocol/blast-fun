/**
 * The direct browser socket: `wss://<live host>/v1/socket` on the hints process. Each message is
 * one SSE event block from the market relay.
 *
 * It is the only unsigned route on the hints service that does work, so it must not become a free
 * fan-out, an amplifier or a way to starve other tabs. It carries only public market data the pages
 * already show, with no account, wallet or write path, so a leaked frame discloses nothing.
 *
 * - The ticket is a cost, not authentication: the web app mints it behind its first-party gate, and
 *   it lives 60 s and is single use. The per-IP and process limits below are the real bound.
 * - The iPhone app sends no Origin, which every browser does, so a socket without one takes only the
 *   app's own ticket. It is minted for a signed-in person, and phones share the addresses of their
 *   mobile networks: the per-IP limits count per person there, under a wider limit per address.
 * - The ticket rides in `Sec-WebSocket-Protocol`, never in the URL, so request logs, history and
 *   Referer never see it, and no refusal echoes it.
 * - Admission runs cheapest first and Redis last, so an unauthenticated request never writes to
 *   Redis and a refusal before the Redis claim never burns a ticket. Redis down fails closed. The
 *   busy and per-IP checks run again after the claim, so a close there (4503, 4429) has spent the
 *   ticket: a retry needs a new one, or it closes 4401. Only a wrong origin or host,
 *   a missing subprotocol, an unattested client address (403), draining (503) and a failed upgrade
 *   (426) are refused before the upgrade: a browser cannot read a pre-upgrade status, so later
 *   refusals accept, then close with a code the client can act on.
 * - Per-IP socket and open counts live in Redis, so they hold at any instance count. Pool, coin and
 *   churn limits are per instance, because they guard that process's own tables and reader.
 * - A `set` changes what an open socket streams without a new ticket or socket. It makes no Redis
 *   call, so its own rate, the per-IP limits and the process tables bound it.
 * - Sockets close at a random 30 to 60 minutes, so turning the socket off, rotating the secret or
 *   changing a limit reaches every socket within an hour.
 */
import { isDeepStrictEqual } from "node:util";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import { attestClientAddress } from "@blast/core/lib/web-security/client-address.ts";
import { ingressAddress, type IngressTrust } from "@blast/core/lib/web-security/ingress.ts";
import { EVENT_CURSOR } from "@blast/core/modules/launchpad-contract/cursor.ts";
import {
  LIVE_APP_ORIGIN,
  verifyLiveTicket,
} from "@blast/core/modules/launchpad-contract/live-ticket.ts";
import {
  displayPriceCoinSchema,
  MARKET_STREAM_BUDGET,
  MARKET_STREAM_PATH,
  marketStreamSubscription,
  marketStreamTopics,
} from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import {
  APP_HOME_COLUMNS,
  type AppHomeColumn,
} from "@blast/core/modules/social/contracts/app-home.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { HomeRankFeed } from "@blast/server/modules/launchpad-market/home-rank-feed.ts";
import type { HintSink } from "@blast/server/lib/hint-subscription.ts";
import { limitedPriceCoins } from "@blast/server/modules/launchpad-market/display-price-feed.ts";
import {
  COIN_SWAPS_PREFIX,
  trackedCuePools,
  trackedSwapCoins,
  type MarketSet,
  type MarketSubscription,
} from "@blast/server/modules/launchpad-market/stream-relay.ts";
import { z } from "zod";
import type { Server, ServerWebSocket, WebSocketHandler } from "bun";
import type { TrustedSite } from "./contracts.ts";
import { randomUUID } from "node:crypto";

/** Limits of the direct browser socket (see the header above). */
export const LIVE_SOCKET = Object.freeze({
  path: "/v1/socket",
  protocol: "blast-live.v1",
  ticketPrefix: "blast-ticket.",
  perIp: Object.freeze({
    sockets: 8,
    opensPerMinute: 20,
    /** Two app Home tabs' shown rows (24 each); Home's rows are the same for everyone, so tabs share most. */
    pools: 48,
    /** Distinct price coins; Create's quote coins (`createQuoteTypes`) do not count. */
    priceCoins: 40,
    /**
     * New pools an address adds on this instance in a minute, by `set` or by a socket's open URL; each
     * can cost an upstream snapshot. Nobody pays for a pool another of the address's streaming sockets
     * holds now. Only an open also gets a let-go window: it does not pay for a pool a socket that paid
     * for it (as a row or a cue pool) let go of within the last minute, so reconnects inside that minute are free and the next
     * one pays. A `set` pays for every other added pool, re-adds included. A normal first minute
     * (measured on dev.blast.fun, 2026-12-24): Home takes 31 (16 rows, 15 for trade cues), Trending 16,
     * back to Launches up to 26, a coin page 3. Three times the address's pool share, so a trader who
     * opens coin after coin still gets live prices.
     */
    addedPoolsPerMinute: 144,
  }),
  /** All iPhone apps behind one address together. `perIp` counts for each person then. */
  appNetwork: Object.freeze({ sockets: 256, opensPerMinute: 600 }),
  /**
   * One resume per subscribed pool, so a tab that reconnects with a cursor on every pool it held is
   * never refused. A browser resume replays the relay's in-memory ring, with no upstream call.
   */
  maxResumes: MARKET_STREAM_BUDGET.maxPoolsPerClient,
  /** Longest client frame per op, in characters. */
  maxClientMessage: Object.freeze({ ping: 128, set: 8_192 }),
  minPingIntervalMs: 1_000,
  setsPerMinute: 10,
  lifetimeMs: Object.freeze({ min: 30 * 60_000, max: 60 * 60_000 }),
  idleTimeoutSeconds: 60,
  maxPayloadBytes: 8_192,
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
 * One atomic step on the private-replay Redis: per-IP socket and open counts
 * across every instance, then the single-use ticket burn. Checks come before
 * any write; Redis owns the clock. A socket's entry expires after the longest
 * socket life, so a crashed instance leaks a slot for at most that long.
 * KEYS: ticket, IP sockets, IP opens. ARGV: ticket ms, socket id, socket entry ms,
 * socket cap, opens cap. An app's socket has two more keys and caps, of its
 * network. Returns 1 admitted, 0 ticket reused, 2 per IP.
 */
const admitScript = redisScript(`
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local life = tonumber(ARGV[3])
for i = 2, #KEYS, 2 do
  redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', now)
  redis.call('ZREMRANGEBYSCORE', KEYS[i + 1], '-inf', now - 60000)
  if redis.call('ZCARD', KEYS[i]) >= tonumber(ARGV[i + 2]) or redis.call('ZCARD', KEYS[i + 1]) >= tonumber(ARGV[i + 3]) then return 2 end
end
if not redis.call('SET', KEYS[1], '1', 'NX', 'PX', ARGV[1]) then return 0 end
for i = 2, #KEYS, 2 do
  redis.call('ZADD', KEYS[i], now + life, ARGV[2])
  redis.call('PEXPIRE', KEYS[i], life)
  redis.call('ZADD', KEYS[i + 1], now, ARGV[2])
  redis.call('PEXPIRE', KEYS[i + 1], 60000)
end
return 1
`);
/** Removal retry pace and bounds. */
const REMOVAL = {
  retryMs: 2_000,
  /**
   * A removal whose answer is lost comes back though Redis no longer has the id. So a key holds more than the sockets
   * it can have open: over three minutes of all an app network's opens.
   */
  idsPerKey: 8 * LIVE_SOCKET.appNetwork.sockets,
  keys: 4_096,
  batchKeys: 64,
} as const;
/** Room past the longest socket life before a leaked slot frees itself. */
const SOCKET_ENTRY_MS = LIVE_SOCKET.lifetimeMs.max + 5 * 60_000;
const MINUTE_MS = 60_000;
/** How long a refused `set` asks the browser to wait, by reason; `rate` and `churn` wait for their window. */
const SET_RETRY_MS = { per_ip: 60_000, busy: 5_000, coin: 60_000 } as const;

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
    options: Readonly<{ resume?: ReadonlyMap<string, string>; homeRank?: HomeRankFeed }>,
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
  /** The trusted site this socket's Origin matched; our own for the iPhone app. */
  site: TrustedSite;
  /** The iPhone app's: it came without an Origin. */
  app: boolean;
  url: URL;
  /** Who the limits count for: the address, and the person once an app's ticket named one. */
  rateKey: string;
  /** The address of an app's socket, for the limits of its network. */
  networkKey?: string;
  /** This socket's member in the shared per-IP set, once Redis admitted it. */
  id: string;
  admitted: boolean;
  /** Redis answered that it has `id`. */
  claimed: boolean;
  closing: boolean;
  slow: boolean;
  lastPing: number;
  /** When this socket's recent `set`s arrived, oldest first. */
  sets: number[];
  /** This socket was refused `rate` in the current window; one more over-rate `set` closes it. */
  rateRefused: boolean;
  held: MarketSet;
  /** The upstream topics `held` stood for when it was taken. The coin list can change after that; what streams does not. */
  topics: ReadonlySet<string>;
  /** The relay handle, once admitted: a `set` before it closes the socket. */
  relay?: MarketSubscription;
  /** Pools (rows or cue pools) this socket paid churn for; only these get a let-go stamp when it stops holding them or closes. */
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
/** `coin`: only the swap tape is refused, as this server does not list its coin. The rest of the set streams. */
type SetRefusal = "rate" | "per_ip" | "churn" | "busy" | "coin";

const NO_STORE = { "Cache-Control": "private, no-store" };
const decoder = new TextDecoder();
/** One frame's bytes are shared by every subscriber; decode them once. */
const texts = new WeakMap<Uint8Array, string>();
const text = (chunk: Uint8Array) => mapEntry(texts, chunk, () => decoder.decode(chunk));

function mapEntry<K, V>(
  table: { get(key: K): V | undefined; set(key: K, value: V): unknown },
  key: K,
  create: () => V,
): V {
  const found = table.get(key);
  if (found !== undefined) {
    return found;
  }
  const value = create();
  table.set(key, value);
  return value;
}

/** The market stream query plus `resume=<pool>~<cursor>`; `cursor` is refused. */
export function liveSocketQuery(url: URL): Query {
  const params = new URLSearchParams(url.search);
  const resumes = params.getAll("resume");
  params.delete("resume");
  if (params.has("cursor") || resumes.length > LIVE_SOCKET.maxResumes) {
    throw new Error("Invalid live query.");
  }
  const request = new Request(`https://live.internal${MARKET_STREAM_PATH}?${params}`);
  const { pools, priceCoins, presale, discovery, homeRank } = marketStreamSubscription(request);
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
    ...(discovery ? { discovery: true } : {}),
    ...(homeRank ? { homeRank: true } : {}),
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
const clientFrame = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("ping"), t: z.int() }),
  z.strictObject({
    op: z.literal("set"),
    seq: z.int(),
    ...marketStreamTopics,
    discovery: z.boolean().optional(),
    home_rank: z.boolean().optional(),
    home_lanes: z
      .array(z.enum(APP_HOME_COLUMNS))
      .max(APP_HOME_COLUMNS.length)
      .refine((lanes) => new Set(lanes).size === lanes.length)
      .optional(),
    trade_cues: z.boolean().optional(),
    swap_coin: displayPriceCoinSchema.nullish(),
  }),
]);

type SetFrame = Extract<z.infer<typeof clientFrame>, { op: "set" }>;

function subscription(frame: SetFrame, rankAllowed: boolean, lanesAllowed: boolean): MarketSet {
  return {
    pools: frame.pools,
    priceCoins: frame.price_coins,
    presale: frame.presale,
    ...(frame.discovery && { discovery: true }),
    ...(rankAllowed && frame.home_rank && { homeRank: true }),
    ...(lanesAllowed && frame.home_lanes?.length && { homeLanes: frame.home_lanes }),
    ...(frame.trade_cues && { tradeCues: true }),
    // A page can know a newly listed coin a minute before this server does.
    ...(frame.swap_coin && indexedPoolCoin(frame.swap_coin) && { swapCoin: frame.swap_coin }),
  };
}

/**
 * The upstream topics a set stands for in today's coin list, each of which can cost a snapshot: pools,
 * trade-cue pools and tapes. What a socket really streams is its `topics`.
 */
const poolTopics = (
  set: Pick<MarketSet, "pools" | "priceCoins" | "tradeCues" | "swapCoin">,
): ReadonlySet<string> =>
  new Set([
    ...set.pools,
    ...trackedCuePools(set.priceCoins, set.tradeCues),
    ...trackedSwapCoins(set.priceCoins, set).map((coin) => COIN_SWAPS_PREFIX + coin),
  ]);

export function createLiveSocket(options: LiveSocketOptions) {
  const sockets = new Set<Socket>();
  const addresses = new Map<string, Address>();
  let draining = false;
  const clock = options.now ?? Date.now;
  // Socket ids to remove from the shared per-IP sets, by key. A failed removal is
  // retried, so a Redis stall or a burst of closes never leaves a phantom slot.
  type Removals = Map<string, Set<string>>;
  /**
   * The website's, the apps', and those of apps whose claim got no answer, so Redis may not have the id. Each has its
   * own room: none pushes out another's.
   */
  const removals = {
    web: new Map() as Removals,
    app: new Map() as Removals,
    unsure: new Map() as Removals,
  };
  const nextRemovals = () => Object.values(removals).find((queue) => queue.size > 0);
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
  // Pools each address let go of that the letting socket paid for, by when, for one minute: an open
  // that asks for them again is a reconnect, not churn.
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
    return recent(
      mapEntry(churn, rateKey, () => []),
      now,
    );
  };

  const reserve = (rateKey: string, pools: readonly string[], step: 1 | -1) => {
    const table = mapEntry(pending, rateKey, () => new Map<string, number>());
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
  /** Charges new topics to the address's minute; the rows and cue pools it paid for go in `paid`. */
  const charge = (data: LiveSocketData, joins: readonly string[], now: number) => {
    addedPools(data.rateKey, now).push(...joins.map(() => now));
    for (const topic of joins) {
      // An open cannot ask for a tape, so a reconnect could never use its stamp.
      if (!topic.startsWith(COIN_SWAPS_PREFIX)) {
        data.paid?.add(topic);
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
  const letPoolsGo = (rateKey: string, topics: Iterable<string>, paid?: ReadonlySet<string>) => {
    const stamped = [...topics].filter((pool) => paid?.has(pool));
    if (!stamped.length) {
      return;
    }
    const table = mapEntry(letGo, rateKey, () => new Map<string, number>());
    const now = clock();
    for (const pool of stamped) {
      table.set(pool, now);
    }
  };
  /** Pools no streaming socket of the address holds now, as pools, cue pools or tape topics: what a `set` or open pays for. */
  const unheld = (rateKey: string, pools: readonly string[]) => {
    const held = new Set(
      [...(addresses.get(rateKey)?.streams ?? [])].flatMap((other) => [...other.topics]),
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
    `${data.site.namespace}:live-app-network:${kind}:${data.networkKey}`;
  const address = (key: string) =>
    mapEntry(
      addresses,
      key,
      (): Address => ({
        sockets: 0,
        streams: new Set(),
        pools: new Map(),
        priceCoins: new Map(),
      }),
    );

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
    for (let queue = nextRemovals(); queue; queue = nextRemovals()) {
      const from = queue;
      const batch = [...from].slice(0, REMOVAL.batchKeys);
      for (const [key] of batch) {
        from.delete(key);
      }
      const results = await Promise.allSettled(
        batch.map(async ([key, ids]) => options.redis.execute(["ZREM", key, ...ids])),
      );
      const failed = batch.filter((_, index) => results[index]!.status === "rejected");
      for (const [key, ids] of failed) {
        forget(from, key, ...ids);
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
  function forget(queue: Removals, key: string, ...ids: readonly string[]) {
    let set = queue.get(key);
    if (!set) {
      if (queue.size >= REMOVAL.keys) {
        return;
      }
      queue.set(key, (set = new Set()));
    }
    for (const id of ids) {
      set.add(id);
      if (set.size > REMOVAL.idsPerKey) {
        set.delete(set.values().next().value!);
      }
    }
  }

  const unclaim = (data: LiveSocketData) => {
    const known = data.claimed ? removals.app : removals.unsure;
    const queue = data.app ? known : removals.web;
    forget(queue, ipKey(data, "sockets"), data.id);
    if (data.networkKey) {
      forget(queue, networkKey(data, "sockets"), data.id);
    }
    void flush();
  };

  const release = (ws: Socket) => {
    const data = ws.data;
    // A socket closed while Redis answers frees its reservation now, not when the claim settles.
    unreserve(data);
    if (!sockets.delete(ws)) {
      return;
    }
    clearTimeout(data.lifetime);
    const relay = data.relay;
    data.relay = undefined;
    relay?.stop();
    if (data.admitted) {
      const entry = address(data.rateKey);
      count(entry.pools, data.held.pools, -1);
      count(entry.priceCoins, data.held.priceCoins, -1);
      entry.streams.delete(data);
      if (data.paid) {
        // Only a socket that streamed, however it closed: a refused open's pools stay unpaid, so new.
        letPoolsGo(data.rateKey, data.topics, data.paid);
      }
      if (--entry.sockets === 0) {
        addresses.delete(data.rateKey);
      }
    }
    if (data.id) {
      unclaim(data);
    }
  };
  const shut = (ws: Socket, code: number) => {
    if (ws.data.closing) {
      return;
    }
    ws.data.closing = true;
    release(ws);
    observeMetric("live.socket.close", { code });
    // Render's edge delivers custom close codes as 1005: the last frame names the code for the browser.
    ws.send(`event: close\ndata: {"code":${code}}\n\n`);
    ws.close(code);
  };

  const sink = (ws: Socket): HintSink => ({
    send(chunk) {
      if (ws.data.closing || ws.send(text(chunk)) === 0) {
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
  const crowded = (rateKey: string, pools: readonly string[], priceCoins: readonly string[]) => {
    const entry = addresses.get(rateKey);
    return (
      !!entry &&
      (distinct(entry.pools, pools) > LIVE_SOCKET.perIp.pools ||
        new Set(limitedPriceCoins([...entry.priceCoins.keys(), ...priceCoins])).size >
          LIVE_SOCKET.perIp.priceCoins)
    );
  };
  /** Moves this socket's share of the address tables from what it holds to `next`, which streams `topics`. */
  const take = (data: LiveSocketData, next: MarketSet, topics = poolTopics(next)) => {
    const entry = address(data.rateKey);
    count(entry.pools, data.held.pools, -1);
    count(entry.priceCoins, data.held.priceCoins, -1);
    // Stamped only once the socket holds a pool neither as a row nor as a cue pool.
    const dropped = [...data.topics].filter((topic) => !topics.has(topic));
    letPoolsGo(data.rateKey, dropped, data.paid);
    for (const pool of dropped) {
      data.paid?.delete(pool);
    }
    count(entry.pools, next.pools, 1);
    count(entry.priceCoins, next.priceCoins, 1);
    data.held = next;
    data.topics = topics;
  };

  /**
   * Removes stale topics first so refused additions cannot leave the old page subscribed. The topics the
   * coin list dropped go too; those it added since are additions, and start only past every check.
   */
  function dropUnwanted(
    data: LiveSocketData,
    relay: MarketSubscription,
    next: MarketSet,
  ): MarketSet {
    const held = data.held;
    const kept: MarketSet = {
      pools: held.pools.filter((pool) => next.pools.includes(pool)),
      priceCoins: held.priceCoins.filter((coin) => next.priceCoins.includes(coin)),
      presale: next.presale === held.presale ? held.presale : null,
      ...(next.discovery && held.discovery ? { discovery: true } : {}),
      ...(next.homeRank && held.homeRank ? { homeRank: true } : {}),
      ...lanesKept(held.homeLanes, next.homeLanes),
      ...(next.tradeCues && held.tradeCues ? { tradeCues: true } : {}),
      ...(next.swapCoin && next.swapCoin === held.swapCoin ? { swapCoin: next.swapCoin } : {}),
    };
    const wanted = poolTopics(kept);
    const topics = new Set([...data.topics].filter((topic) => wanted.has(topic)));
    if (topics.size < data.topics.size || !isDeepStrictEqual(held, kept)) {
      take(data, kept, topics);
      relay.set(kept, topics);
    }
    return kept;
  }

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
          String(SOCKET_ENTRY_MS),
          String(LIVE_SOCKET.perIp.sockets),
          String(LIVE_SOCKET.perIp.opensPerMinute),
          ...(data.networkKey
            ? [
                String(LIVE_SOCKET.appNetwork.sockets),
                String(LIVE_SOCKET.appNetwork.opensPerMinute),
              ]
            : []),
        ],
      );
    } catch {
      // A deadline can fire after the script ran: remove the entry it may have added.
      unclaim(data);
      data.id = "";
      return LIVE_CLOSE.busy;
    }
    if (result === 1) {
      data.claimed = true;
      return null;
    }
    // Both refusals happen before the add: nothing to remove.
    data.id = "";
    return result === 2 ? LIVE_CLOSE.perIp : LIVE_CLOSE.ticket;
  };

  async function admit(ws: Socket) {
    const data = ws.data;
    const ticket = verifyLiveTicket(
      options.gatewaySecret,
      data.ticket,
      data.app ? LIVE_APP_ORIGIN : data.site.siteOrigin,
    );
    data.ticket = "";
    if (!ticket || (data.app && !ticket.browser)) {
      return shut(ws, LIVE_CLOSE.ticket);
    }
    if (data.app) {
      data.networkKey = data.rateKey;
      data.rateKey = `app-${ticket.browser}`;
    }
    let query: Query;
    try {
      query = liveSocketQueryForSite(data.url, Boolean(siteRank(data.site)));
    } catch {
      return shut(ws, LIVE_CLOSE.query);
    }
    if (crowded(data.rateKey, query.pools, query.priceCoins)) {
      return shut(ws, LIVE_CLOSE.perIp);
    }
    if (draining || !options.relay.admits(query.pools, query.priceCoins)) {
      return shut(ws, LIVE_CLOSE.busy);
    }
    // The open's new pools share the `set` churn budget (`joinsOf`), so only many fresh opens of new
    // pools are refused. Reserved while Redis answers, so parallel opens cannot both pass the edge.
    const reserving = joinsOf(data.rateKey, query.pools);
    if (churnUsed(data.rateKey, clock(), reserving) > LIVE_SOCKET.perIp.addedPoolsPerMinute) {
      return shut(ws, LIVE_CLOSE.perIp);
    }
    const { request, resume, ...held } = query;
    let refused: number | null;
    try {
      reserve(data.rateKey, reserving, 1);
      data.reserved = reserving;
      // Hold this address's pools and coins while Redis answers, so parallel opens cannot overrun them.
      data.admitted = true;
      address(data.rateKey).sockets++;
      take(data, held);
      refused = await claim(data, ticket);
    } finally {
      unreserve(data);
    }
    if (refused) {
      return shut(ws, refused);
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
    if (churnUsed(data.rateKey, now, joins) > LIVE_SOCKET.perIp.addedPoolsPerMinute) {
      return shut(ws, LIVE_CLOSE.perIp);
    }
    stream(ws, request, resume, joins, now);
  }

  /** Hands an admitted socket to the relay; charges its new pools only once the relay takes it. */
  function stream(
    ws: Socket,
    request: Request,
    resume: Query["resume"],
    joins: readonly string[],
    now: number,
  ) {
    const data = ws.data;
    const result = options.relay.subscribe(request, sink(ws), {
      resume,
      homeRank: siteRank(data.site),
    });
    if (result instanceof Response) {
      return shut(ws, result.status === 400 ? LIVE_CLOSE.query : LIVE_CLOSE.busy);
    }
    if (data.closing) {
      return result.stop();
    }
    data.relay = result;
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
  function changeSet(
    ws: Socket,
    { seq, swap_coin: wantedTape }: SetFrame,
    next: MarketSet,
    now: number,
  ) {
    const data = ws.data;
    const relay = data.relay;
    if (!relay || data.closing) {
      return shut(ws, LIVE_CLOSE.message);
    }
    const answer = (...result: [] | [SetRefusal, number]) => {
      const held = data.held;
      ws.send(
        `event: set\ndata: ${JSON.stringify({
          seq,
          ok: result.length === 0,
          reason: result[0],
          retry_ms: result[1],
          held: {
            pools: held.pools,
            price_coins: held.priceCoins,
            presale: held.presale,
            discovery: held.discovery,
            home_rank: held.homeRank,
            home_lanes: held.homeLanes,
            trade_cues: held.tradeCues,
            swap_coin: held.swapCoin,
          },
        })}\n\n`,
      );
    };
    if (draining) {
      return answer("busy", SET_RETRY_MS.busy);
    }
    const sets = recent(data.sets, now);
    if (sets.length >= LIVE_SOCKET.setsPerMinute) {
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
    if (crowded(data.rateKey, pools, coins)) {
      return answer("per_ip", SET_RETRY_MS.per_ip);
    }
    // Only a pool a streaming socket of the address holds now, this one included, is free: a `set` gets
    // no let-go window, so a socket flipping between two sets pays for every re-add.
    const poolJoins = unheld(data.rateKey, [...poolTopics(next)]);
    const over = churnUsed(data.rateKey, now, poolJoins) - LIVE_SOCKET.perIp.addedPoolsPerMinute;
    if (over > 0) {
      return answer("churn", churnRetryMs(data.rateKey, over, now));
    }
    if (!options.relay.fits(pools, next.tradeCues ? next.priceCoins : coins, next)) {
      return answer("busy", SET_RETRY_MS.busy);
    }
    take(data, next);
    charge(data, poolJoins, now);
    if (wantedTape && !next.swapCoin) {
      answer("coin", SET_RETRY_MS.coin);
    } else {
      answer();
    }
    relay.set(next);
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
      void admit(ws).catch(() => shut(ws, LIVE_CLOSE.busy));
    },
    message(ws, message) {
      const now = clock();
      if (typeof message !== "string" || message.length > LIVE_SOCKET.maxClientMessage.set) {
        return shut(ws, LIVE_CLOSE.message);
      }
      let frame: z.infer<typeof clientFrame>;
      try {
        frame = clientFrame.parse(JSON.parse(message));
      } catch {
        return shut(ws, LIVE_CLOSE.message);
      }
      if (frame.op === "set") {
        const next = subscription(frame, !!siteRank(ws.data.site), !!options.homeLanes);
        return changeSet(ws, frame, next, now);
      }
      const { t } = frame;
      if (
        message.length > LIVE_SOCKET.maxClientMessage.ping ||
        now - ws.data.lastPing < LIVE_SOCKET.minPingIntervalMs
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
      const origin = request.headers.get("origin");
      const app = origin === null;
      const site = app ? sites[0] : sites.find(({ siteOrigin }) => siteOrigin === origin);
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
        app,
        url: new URL(request.url),
        rateKey: client.rateKey,
        id: "",
        admitted: false,
        claimed: false,
        closing: false,
        slow: false,
        lastPing: 0,
        sets: [],
        rateRefused: false,
        held: { pools: [], priceCoins: [], presale: null },
        topics: new Set(),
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
        .then(() => (nextRemovals() ? flush() : undefined))
        .finally(() => {
          stopped = true;
          clearTimeout(retry);
        });
    },
  };
}

export type LiveSocket = ReturnType<typeof createLiveSocket>;
