import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { z } from "zod";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { redisScript, type RedisCommands } from "@blast/core/lib/redis.ts";
import {
  PAD_HOME_LIST_MOST_MS, PAD_HOME_LIST_NAMES, PAD_HOME_READ_MS, PAD_HOME_SCOPES, padHomeListPath, padHomePageSchema, padHomeQuery,
  type PadHome, type PadHomeCoin, type PadHomeList, type PadHomePage, type PadHomeScope,
} from "@blast/core/modules/launchpad-contract/pad-home.ts";

import { trendingPreloadKey } from "../social/app-trending/preload.ts";
import { createReadCache, SHARED_READ_TTL_MS } from "../social/read-cache.ts";

/**
 * Keeps the first page of every list of every launchpad's coins, for the app's first screen. Every page stands alone in
 * the read cache's Redis with the time it was read, and goes away by that time, so a list that fails never looks newer than
 * it is and never takes another one with it. Whichever process takes a page's turn reads it for all: one read of a page in
 * each `everyMs`, however many processes and people ask. A process also keeps the last pages itself, for when Redis is away.
 */

/** One read of blast-infra: the text of a 200, or an error. */
export type PadHomeRead = (path: string, timeoutMs?: number) => Promise<string>;

/** Pages that one process reads at the same time. */
const AT_ONCE = 2;
/** 4 lists every 5s and 16 every 15s need 28 starts in 15s. Leave room for a late tick. */
export const PAD_HOME_TICK_MS = 200;
const START_GAP_MS = 400;
// Allow the reader's six-second snapshot plus checkout and transfer. A crashed owner loses its turn automatically.
const SCHEDULED_READ_MS = 7_000;
const GLOBAL_LEASE_MS = SCHEDULED_READ_MS + 500;
// The median ranking without a competing volume or graduated read was 740 ms.
// Leave one second for it on both sides of the lease boundary. Never delay
// a ranking or wait on a missing lease.
const RANK_HEAD_START_MS = 1_000;
const RETRY_STORE_MS = 1_000;
/** What the app opens with is read more often than one launchpad's own lists. */
const everyMs = (scope: PadHomeScope) => (scope === "all" ? 1 : 3) * PAD_HOME_READ_MS;
/** Without Redis nobody shares, so every process reads less. */
const ALONE_TIMES = 3;
/** How long an answer waits for lists that nobody has yet, its looks into Redis included. The API gives up on a request after four seconds, and it can take two until it gets here. */
const FIRST_WAIT_MS = 1_500;
/** After a time without anybody, the old lists are given only when new ones don't come soon. */
const OLD_WAIT_MS = 1_000;
const OLD_MS = 60_000;
/** Each look waits twice as long as the one before. */
const FIRST_LOOK_MS = 100;
/** What still isn't there then is waited for again only after this. */
const WAIT_AGAIN_MS = 60_000;
/** While Redis connects, a process that just started doesn't read everything for itself. */
const START_MS = 10_000;
/** The clocks of two servers are never this far apart. */
const CLOCKS_MS = 10_000;
/** The CDN and this process keep an answer for some seconds more, inside of the ten minutes. */
const DROP_MS = PAD_HOME_LIST_MOST_MS - 40_000;
/** A process looks into Redis once a second at most for each answer. */
const HELD_MS = 1_000;
const HELD_STALE_MS = 4_000;
/** Twenty coins are about 70 KB. */
export const PAD_HOME_PAGE_BYTES = 256 * 1_024;
const MAX_STORED = 128 * 1_024;

type Page = Readonly<{ readMs: number; page: PadHomePage }>;
type Turn = Readonly<{ scope: PadHomeScope; name: PadHomeList }>;
const idOf = ({ scope, name }: Turn) => `${scope}:${name}`;
const turnsOf = (scope: PadHomeScope): readonly Turn[] => PAD_HOME_LIST_NAMES.map((name) => ({ scope, name }));
/** Everything together first. */
const TURNS = PAD_HOME_SCOPES.flatMap(turnsOf);
const VOLUME = TURNS.filter(({ name }) => name === "trending");

/** A chart of a few points needs six digits, and the line is most of a coin's size. */
function shortPrice(price: string): string {
  const [whole, digits = ""] = price.split(".") as [string, string?];
  const kept = (/^0*\d{0,6}/.exec(digits)?.[0] ?? "").replace(/0+$/, "");
  return kept ? `${whole}.${kept}` : whole;
}
const slim = (coin: PadHomeCoin): PadHomeCoin => (coin.price_usd_line ? { ...coin, price_usd_line: coin.price_usd_line.map((price) => price && shortPrice(price)) } : coin);

const zip = promisify(gzip);
const unzip = promisify(gunzip);
const storedSchema = z.string().max(MAX_STORED).regex(/^\d{1,16}:[0-9a-f]{64}:[A-Za-z0-9+/=]+$/);
/** Throws for a page that couldn't be kept or sent. */
async function packed(page: PadHomePage): Promise<string> {
  const body = (await zip(JSON.stringify(page))).toString("base64");
  if (body.length > MAX_STORED - 100) throw new RangeError("A list of the app's Home is too large.");
  return body;
}
/** `<read time>:<signature>:<packed page>`. The time goes first, so a page that is already here isn't unpacked again. */
function pageCodec(signingKey: string) {
  const macKey = createHmac("sha256", signingKey).update("blast.pad-home").digest();
  const sign = (key: string, readMs: string, body: string) => createHmac("sha256", macKey).update(`${key}\0${readMs}\0${body}`).digest();
  return {
    seal: (key: string, readMs: number, body: string) => `${readMs}:${sign(key, String(readMs), body).toString("hex")}:${body}`,
    /** Null when it is missing, not newer than `afterMs`, from after `untilMs`, or not ours. */
    async open(key: string, value: unknown, afterMs: number, untilMs: number): Promise<Page | null> {
      const stored = storedSchema.safeParse(value).data;
      if (!stored) return null;
      const [readMs, mac, body] = stored.split(":") as [string, string, string];
      if (Number(readMs) <= afterMs || Number(readMs) > untilMs || !timingSafeEqual(sign(key, readMs, body), Buffer.from(mac, "hex"))) return null;
      const text = await unzip(Buffer.from(body, "base64"), { maxOutputLength: 2 * PAD_HOME_PAGE_BYTES });
      return { readMs: Number(readMs), page: padHomePageSchema.parse(JSON.parse(text.toString())) };
    },
  };
}
/** Stores a page unless a newer one is there: a slow read never takes the place of one that began after it. */
const publishPage = redisScript(`
local there = tonumber(string.match(redis.call("GETRANGE", KEYS[1], 0, 16), "^(%d+):"))
local mine = tonumber(ARGV[1])
if there and there >= mine and there <= mine + tonumber(ARGV[4]) then return 0 end
redis.call("SET", KEYS[1], ARGV[2], "PX", ARGV[3])
return 1`);

/** Take at most one scheduled turn across all servers, even if the last read already failed.
 * KEYS[1] spaces starts. KEYS[2] protects the four market-wide lists from running on top of each other.
 * KEYS[3] is Trending's read-only preload lease. Individual pads remain eligible throughout.
 * Each remaining key is a page turn, with the corresponding interval in ARGV one place earlier. */
const scheduledTurn = redisScript(`
if redis.call("EXISTS", KEYS[1]) == 1 then return {} end
local busy = redis.call("GET", KEYS[2])
local rank = redis.call("PTTL", KEYS[3])
local reserve = rank >= 0 and (rank <= ${RANK_HEAD_START_MS} or rank >= ${SHARED_READ_TTL_MS - RANK_HEAD_START_MS})
local result = {0}
for i = 4, #KEYS do
  local every = tonumber(ARGV[i - 1])
  local global = every == ${PAD_HOME_READ_MS}
  local left = redis.call("PTTL", KEYS[i])
  if left == -2 and result[1] == 0 and not (global and (busy or reserve)) then
    if global then redis.call("SET", KEYS[2], ARGV[2], "PX", ${GLOBAL_LEASE_MS}) end
    redis.call("SET", KEYS[i], ARGV[2], "PX", global and ${GLOBAL_LEASE_MS} or every)
    redis.call("SET", KEYS[1], "1", "PX", ARGV[1])
    result[1] = i - 3
    left = every
  elseif global and busy and left > 0 and redis.call("GET", KEYS[i]) == busy then
    left = left - ${GLOBAL_LEASE_MS - PAD_HOME_READ_MS}
  end
  result[i - 2] = left
end
return result`);

/** Keep the original five-second cadence on success and failure. PEXPIRE deletes the turn if already due.
 * A delayed owner cannot release another process's read or shorten its cooldown. */
const finishGlobal = redisScript(`
if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
redis.call("DEL", KEYS[1])
if redis.call("GET", KEYS[2]) == ARGV[1] then
  redis.call("PEXPIRE", KEYS[2], redis.call("PTTL", KEYS[2]) - ${GLOBAL_LEASE_MS - PAD_HOME_READ_MS})
end
return 1`);

type Seen = Readonly<{ coin: PadHomeCoin; checkpoint: number; readMs: number }>;
/** Each coin once, as the furthest checkpoint knew it. */
function newestCoins(pages: readonly Page[]): ReadonlyMap<string, Seen> {
  const coins = new Map<string, Seen>();
  for (const { readMs, page } of pages) {
    for (const coin of page.coins) {
      const checkpoint = (coin.pad === "blast" ? page.provenance.checkpoint : page.pads_checkpoint) ?? -1;
      const seen = coins.get(coin.launch_id);
      if (!seen || checkpoint > seen.checkpoint || (checkpoint === seen.checkpoint && readMs > seen.readMs)) coins.set(coin.launch_id, { coin, checkpoint, readMs });
    }
  }
  return coins;
}

function listOf({ scope, name }: Turn, { readMs, page }: Page, coins: ReadonlyMap<string, Seen>): NonNullable<PadHome["lists"][PadHomeList]> {
  const { coins: rows, next_offset: offset, next_cursor: place, ...progress } = page;
  const status = padHomeQuery(scope, name).get("status");
  const query = new URLSearchParams([...padHomeQuery(scope, name)]);
  // Only this order goes on from a place.
  const cursor = query.get("sort") === "graduation" ? place : null;
  if (cursor) query.set("cursor", cursor);
  else if (offset !== null) query.set("offset", String(offset));
  return {
    read_ms: readMs, ...progress, next: cursor || offset !== null ? query.toString() : null,
    // A coin that graduated since this list was read isn't bonding any more.
    launch_ids: rows.map(({ launch_id: id }) => id).filter((id) => status === undefined || coins.get(id)!.coin.status === status),
  };
}

export type PadHomeOptions = Readonly<{
  /** The read cache's connection, and the names and the key of its entries. Null: every process reads for itself. */
  store: Readonly<{ redis: RedisCommands; namespace: string; trendingNamespace?: string; signingKey: string }> | null;
  read: PadHomeRead;
  now?: () => number;
  /** How long an answer waits for lists that aren't there, and for ones that are old. */
  waits?: Readonly<{ first: number; old: number }>;
}>;

export function createPadHome({ store, read, now = Date.now, waits = { first: FIRST_WAIT_MS, old: OLD_WAIT_MS } }: PadHomeOptions) {
  const volume = createReadCache<ReadonlyMap<string, Seen>>(PAD_HOME_READ_MS, 1, now);
  const codec = store && pageCodec(store.signingKey);
  const pages = new Map<string, Page>();
  const globalKey = `${store?.namespace}:pad-home:v1:global`;
  const keyOf = (turn: Turn, what: "page" | "turn") => `${store?.namespace}:pad-home:v1:${idOf(turn)}:${what}`;
  const held = createReadCache<string | null>(HELD_MS, PAD_HOME_SCOPES.length, now, { ms: HELD_STALE_MS, label: "launchpad.pad_home" });

  function kept(turn: Turn): Page | null {
    const page = pages.get(idOf(turn));
    return page && now() - page.readMs < DROP_MS ? page : null;
  }
  const ageOf = (turn: Turn): number => now() - (kept(turn)?.readMs ?? 0);
  function keep(turn: Turn, page: Page): void {
    if (page.readMs > (kept(turn)?.readMs ?? 0)) pages.set(idOf(turn), page);
  }

  /** What the others read since. False when Redis doesn't answer. */
  async function pull(turns: readonly Turn[]): Promise<boolean> {
    if (!store || !codec) return false;
    if (turns.length === 0) return true;
    try {
      const values = z.array(z.unknown()).length(turns.length).parse(await store.redis.execute(["MGET", ...turns.map((turn) => keyOf(turn, "page"))]));
      await Promise.all(turns.map(async (turn, place) => {
        const page = await codec.open(keyOf(turn, "page"), values[place], kept(turn)?.readMs ?? 0, now() + CLOCKS_MS).catch(() => null);
        if (page) keep(turn, page);
      }));
      return true;
    } catch (error) {
      observeMetric("launchpad.pad_home_store", { step: "read", outcome: "failed", cause: errorLabel(error) });
      return false;
    }
  }
  async function publish(turn: Turn, readMs: number, body: string): Promise<"shared" | "late" | "alone"> {
    if (!store || !codec) return "alone";
    const key = keyOf(turn, "page");
    try {
      const stored = await publishPage(store.redis, [key], [String(readMs), codec.seal(key, readMs, body), String(DROP_MS), String(CLOCKS_MS)]);
      if (stored === 1) return "shared";
      // Somebody began after this read and was faster.
      await pull([turn]);
      return "late";
    } catch (error) {
      observeMetric("launchpad.pad_home_store", { step: "write", outcome: "failed", cause: errorLabel(error) });
      return "alone";
    }
  }

  /** The next moment that this process may try a page's turn. */
  const nextMs = new Map<string, number>();
  const waiting = new Map<string, Turn>();
  let running = 0;
  let stopped = false;

  /** One process has a page's turn for `everyMs`, whatever comes of it: a list that fails is asked no more often than one that doesn't. */
  async function takeTurn(turn: Turn): Promise<boolean> {
    const every = everyMs(turn.scope);
    // Processes that read for themselves don't all do it at the same moment.
    const alone = () => { nextMs.set(idOf(turn), now() + ALONE_TIMES * every * (0.9 + Math.random() / 5)); return true; };
    nextMs.set(idOf(turn), now() + every);
    if (!store) return alone();
    try {
      if (await store.redis.execute(["SET", keyOf(turn, "turn"), "1", "NX", "PX", String(every)]) === "OK") return true;
      nextMs.set(idOf(turn), now() + every / 5);
      return false;
    } catch {
      return alone();
    }
  }
  async function readPage(turn: Turn, owner?: string): Promise<void> {
    if (!owner && !await takeTurn(turn)) return;
    const { scope, name } = turn;
    const [readMs, began] = [now(), performance.now()];
    const observe = (outcome: string, more: Readonly<Record<string, string | number>>, sampleRate = 1) =>
      observeMetric("launchpad.pad_home_list", { scope, list: name, outcome, ms: Math.round(performance.now() - began), ...more }, { sampleRate });
    try {
      const text = await read(padHomeListPath(scope, name), owner ? SCHEDULED_READ_MS : undefined);
      const { coins, ...rest } = padHomePageSchema.parse(JSON.parse(text));
      if (scope !== "all" && coins.some(({ pad }) => pad !== scope)) throw new TypeError("A launchpad's list has another one's coin.");
      const page: Page = { readMs, page: { ...rest, coins: coins.map(slim) } };
      const body = await packed(page.page);
      keep(turn, page);
      observe(await publish(turn, readMs, body), { bytes: body.length }, 0.05);
    } catch (error) {
      observe("failed", { cause: errorLabel(error) });
    } finally {
      if (owner && scope === "all" && store) {
        try {
          await finishGlobal(store.redis, [globalKey, keyOf(turn, "turn")], [owner]);
        } catch (error) {
          observeMetric("launchpad.pad_home_store", { step: "release", outcome: "failed", cause: errorLabel(error) });
        }
      }
    }
  }
  const done = () => { running -= 1; next(); };
  /** How many of its own turns a page has missed. The first of equals is the one that was wanted first. */
  const missed = (turn: Turn) => (now() - (nextMs.get(idOf(turn)) ?? 0)) / everyMs(turn.scope);
  function next(): void {
    while (!stopped && running < AT_ONCE && waiting.size > 0) {
      const turn = [...waiting.values()].reduce((first, each) => (missed(each) > missed(first) ? each : first));
      waiting.delete(idOf(turn));
      running += 1;
      void readPage(turn).catch(() => undefined).finally(done);
    }
  }
  function want(turns: readonly Turn[]): void {
    for (const turn of turns) if (now() >= (nextMs.get(idOf(turn)) ?? 0)) waiting.set(idOf(turn), turn);
    next();
  }

  const waitAgainMs = new Map<PadHomeScope, number>();
  /** Only the first people to ask ever wait. `until`: by `performance.now()`. */
  async function waitForReads(scope: PadHomeScope, turns: readonly Turn[], until: (missing: boolean) => number): Promise<void> {
    const left = () => turns.filter((turn) => ageOf(turn) >= OLD_MS);
    if (left().length === 0 || now() < (waitAgainMs.get(scope) ?? 0)) return;
    waitAgainMs.set(scope, now() + WAIT_AGAIN_MS);
    let shared = true;
    for (let look = FIRST_LOOK_MS; left().length > 0; look *= 2) {
      const end = until(left().some((turn) => !kept(turn)));
      const rest = end - performance.now();
      if (rest <= 0) return;
      await delay(Math.min(look, rest));
      // Without Redis only this process's own reads can bring them.
      if (shared && left().length > 0) shared = await inTime(pull(left()), end);
    }
  }
  /** False when it isn't there by then. */
  const inTime = (work: Promise<boolean>, until: number) => {
    const end = new AbortController();
    return Promise.race([work, delay(Math.max(0, until - performance.now()), false, { signal: end.signal }).catch(() => false)]).finally(() => end.abort());
  };

  function answerOf(scope: PadHomeScope): PadHome | null {
    const found = turnsOf(scope).flatMap((turn) => kept(turn) ?? []);
    if (found.length === 0) return null;
    const coins = newestCoins(found);
    const list = (name: PadHomeList) => { const page = kept({ scope, name }); return page && listOf({ scope, name }, page, coins); };
    const lists: PadHome["lists"] = { trending: list("trending"), new: list("new"), bonding: list("bonding"), graduated: list("graduated") };
    const shown = new Set(Object.values(lists).flatMap((list) => list?.launch_ids ?? []));
    return { pad: scope === "all" ? null : scope, lists, coins: [...coins].filter(([id]) => shown.has(id)).map(([, { coin }]) => coin), next_read_ms: PAD_HOME_READ_MS };
  }
  /** Null when there is nothing to show. That is kept for a second too. */
  async function load(scope: PadHomeScope): Promise<string | null> {
    const turns = turnsOf(scope);
    const began = performance.now();
    const due = () => turns.filter((turn) => ageOf(turn) >= everyMs(scope));
    const shared = await inTime(pull(due()), began + waits.old);
    // Warm visits must not start a second global refresh behind the publisher's back.
    // Keep on-demand reads for missing or old pages and when publishing is unavailable.
    const publishing = scope === "all" && shared && now() < publisherUntil;
    want(publishing ? due().filter(turn => ageOf(turn) >= OLD_MS) : due());
    await waitForReads(scope, turns, (missing) => began + (missing ? waits.first : waits.old));
    const home = answerOf(scope);
    const text = home && JSON.stringify(home);
    const times = Object.values(home?.lists ?? {}).flatMap((list) => list?.read_ms ?? []);
    const missing = turns.length - times.length;
    observeMetric("launchpad.pad_home", { scope, outcome: text ? "ready" : "unavailable", missing, oldest_ms: text ? now() - Math.min(...times) : null, bytes: text?.length ?? 0, ms: Math.round(performance.now() - began) }, { sampleRate: missing > 0 ? 1 : 0.02 });
    return text;
  }

  const bornMs = now();
  let met = false;
  let nextTick = 0;
  let publisherUntil = 0;
  async function schedule(): Promise<void> {
    // Keep one slot free for a cold interactive page, including during Redis contention.
    if (stopped || running >= AT_ONCE - 1) return;
    // Oldest deadline first, so even a badly delayed publisher visits every launchpad.
    const dueAt = (turn: Turn) => nextMs.get(idOf(turn)) ?? bornMs;
    const due = TURNS.filter(turn => dueAt(turn) <= now()).sort((a, b) => dueAt(a) - dueAt(b));
    if (!due.length) return;
    const alone = () => {
      publisherUntil = 0;
      nextTick = now() + RETRY_STORE_MS;
      if (!stopped) want([due[0]!]);
    };
    if (!store) return alone();
    // Reserve capacity before the Redis round trip. A foreground read can arrive in the meantime.
    running += 1;
    const owner = randomUUID();
    let chosen: Turn | undefined;
    try {
      const result = await scheduledTurn(store.redis, [`${store.namespace}:pad-home:v1:pace`, globalKey, trendingPreloadKey(store.trendingNamespace ?? store.namespace), ...due.map(turn => keyOf(turn, "turn"))],
        [String(START_GAP_MS), owner, ...due.map(turn => String(everyMs(turn.scope)))]);
      const [winner, ...leases] = z.array(z.number().int()).parse(result);
      const at = now();
      leases.forEach((left, i) => { if (left > 0) nextMs.set(idOf(due[i]!), at + left); });
      if (winner) chosen = due[winner - 1];
    } catch (error) {
      observeMetric("launchpad.pad_home_store", { step: "schedule", outcome: "failed", cause: errorLabel(error) });
      alone();
    } finally {
      if (chosen && !stopped) void readPage(chosen, owner).catch(() => undefined).finally(done);
      else done();
    }
  }
  return {
    /** The answer as JSON text, or null when there is none. */
    read: (scope: PadHomeScope): Promise<string | null> => held.read(scope, () => load(scope)),
    /** Signed-in Trending can borrow these signed pages. A miss never starts a Home refresh. */
    trendingCoins: () => volume.read("volume", async () => {
      await pull(VOLUME);
      return newestCoins(VOLUME.flatMap(turn => kept(turn) ?? []));
    }),
    /** Check for one scheduled start. Direct requests can still fill missing pages immediately. */
    async keepReady(): Promise<void> {
      if (stopped || now() < nextTick) return;
      if (store && !met && now() - bornMs < START_MS) {
        met = await pull(TURNS);
        if (!met) { nextTick = now() + RETRY_STORE_MS; return; }
      }
      publisherUntil = now() + RETRY_STORE_MS;
      await schedule();
    },
    /** The server is going away: no more reads begin. */
    stop(): void {
      stopped = true;
      waiting.clear();
    },
  };
}
export type PadHomeTrending = ReturnType<typeof createPadHome>["trendingCoins"];
export type PadHomeReader = ReturnType<typeof createPadHome>["read"];
