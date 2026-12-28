import { readPlaces, type ReadPlaces } from "./read-places.ts";
import { gunzip, gzip } from "node:zlib";
import { promisify } from "node:util";

import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { readsHolderHistory } from "@blast/core/modules/backend-api/holder-history.ts";
import { MARKET_BODY_LIMIT_BYTES, type MarketTextResponse, type MarketUpstream } from "@blast/server/modules/launchpad-market/routes.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

type PublicRead = <T>(key: string, load: () => Promise<T>, cacheMs: number, valueReadAt?: (value: T) => number) => Promise<T>;
const MAX_CACHED_BODY_BYTES = 256 * 1_024;
/** A packed body with its signature stays inside one shared cache value (512 KB). */
const MAX_PACKED_BYTES = 448 * 1_024;
const PACKED = "gzip:";
const zip = promisify(gzip);
const unzip = promisify(gunzip);

/**
 * A busy pool's full candle page is about 720 KB. Kept out of the cache, it made every reader wait for another's read and
 * then run its own. JSON never starts with `gzip:`. Null when the body cannot be kept: it is too large even packed.
 */
async function pack(text: string): Promise<string | null> {
  if (Buffer.byteLength(text) <= MAX_CACHED_BODY_BYTES) return text;
  const packed = await zip(text, { level: 1 }).then((bytes) => PACKED + bytes.toString("base64"), () => null);
  return packed !== null && packed.length <= MAX_PACKED_BYTES ? packed : null;
}

/** The process's unpacking under way: each relayed request has its own upstream, and bundles have their own copy of this file. */
const unpacking = processSingleton("market.unpacking", () => new Map<string, Readonly<{ kept: string; text: Promise<string> }>>());

/** Readers that shared a read unpack it once. */
export function unpack(key: string, kept: string): string | Promise<string> {
  if (!kept.startsWith(PACKED)) return kept;
  const same = unpacking.get(key);
  if (same?.kept === kept) return same.text;
  const text = unzip(Buffer.from(kept.slice(PACKED.length), "base64")).then(String);
  const entry = { kept, text };
  unpacking.set(key, entry);
  const done = () => { if (unpacking.get(key) === entry) unpacking.delete(key); };
  void text.then(done, done);
  return text;
}

/** How long an answer that misses its hint's checkpoint is shared: over before its reader asks again (`BEHIND_RETRY_MS`, a second). */
export const BEHIND_SHARED_MS = 500;
/** The shared public read cache's ceiling: a longer TTL throws there and the relay answers 502. */
export const LINKS_SHARED_MS = 10_000;

/** The app's reads of open coins may take this many of the reader's places from each process, so the website keeps the rest. */
export const OPEN_COIN_READS = Object.freeze({ most: 6, waiting: 60, waitMs: 500 });
const OPEN_COIN = /^\/v1\/pads\/coins\/0x/;
const BUSY: MarketTextResponse = Object.freeze({ status: 503, text: "{}" });

/** Whether a body names a checkpoint before `at`; one that is not JSON is relayed as it is. */
function behind(text: string, at: number): boolean {
  try {
    const checkpoint = (JSON.parse(text) as { provenance?: { checkpoint?: unknown } } | null)?.provenance?.checkpoint;
    return typeof checkpoint !== "number" || checkpoint < at;
  } catch {
    return false;
  }
}

function usable(text: string, answers: (body: unknown) => boolean): boolean {
  try {
    return answers(JSON.parse(text));
  } catch {
    return false;
  }
}

/** Private fields keep provider bodies out of serialized errors and metrics. */
class UncachedResponseDefinition extends Error {
  readonly #reply: MarketTextResponse;

  constructor(reply: MarketTextResponse) {
    super("Market response is not cacheable");
    this.#reply = reply;
  }

  reply(): MarketTextResponse {
    return { ...this.#reply };
  }
}

// Next bundles share in-flight reads, including the exceptions carrying an
// uncached response. They must agree on the constructor used by instanceof.
const UncachedResponse = processSingleton("market.uncached-response", () => UncachedResponseDefinition);

/** Share successful public market data, never credentials, readiness or errors. */
export function cachedMarketUpstream(upstream: MarketUpstream, publicRead: PublicRead, openCoins: ReadPlaces = readPlaces(OPEN_COIN_READS)): MarketUpstream {
  const origin = new URL(upstream.origin).origin;
  function cacheKey(input: RequestInfo | URL, init?: RequestInit): string | null {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    return method === "GET" && url.origin === origin && /^\/v1\/(?:(?:pools|coins|launches)\/|pads\/coins)/.test(url.pathname) ? url.href : null;
  }

  async function source(input: RequestInfo | URL, init?: RequestInit): Promise<MarketTextResponse> {
    // Runtime callers supply a service deadline, not a browser disconnect signal:
    // one visitor must not cancel every coalesced caller's read.
    const response = await upstream.fetch(input, init);
    const text = await readBoundedText(response, MARKET_BODY_LIMIT_BYTES);
    if (text === null) throw new RangeError("Market body exceeds the read limit");
    return { status: response.status, text };
  }

  /**
   * Linked holders and distributions are expensive historical reads that change slowly. They
   * share for the cache's ceiling (ten seconds, `public-read-cache.ts`) instead of five; the CDN
   * holds them a minute (`LINKS_CACHE_CONTROL`), so most visits never reach the origin.
   */
  const sharedMs = (key: string) => (readsHolderHistory(key) ? LINKS_SHARED_MS : 5_000);

  async function shared(key: string, input: RequestInfo | URL, init?: RequestInit, answers: (body: unknown) => boolean = () => true, at?: number, sharedFor?: number): Promise<MarketTextResponse> {
    const keptFor = sharedFor ?? sharedMs(key);
    const isOpenCoin = sharedFor !== undefined && OPEN_COIN.test(new URL(key).pathname);
    let missed = false;
    try {
      // The suffix keeps packed bodies from servers of the release before, which would relay them as they are.
      const kept = await publicRead(`${key}#packed`, async () => {
        const reply = isOpenCoin ? (await openCoins(() => source(input, init))) ?? BUSY : await source(input, init);
        if (reply.status !== 200 || !usable(reply.text, answers)) throw new UncachedResponse(reply);
        missed = at !== undefined && behind(reply.text, at);
        const packed = await pack(reply.text);
        if (packed === null) throw new UncachedResponse(reply);
        return packed;
      }, keptFor, () => missed ? Date.now() + BEHIND_SHARED_MS - keptFor : Infinity);
      return { status: 200, text: await unpack(key, kept) };
    } catch (error) {
      if (error instanceof UncachedResponse) return error.reply();
      throw error;
    }
  }

  /**
   * `at`: the checkpoint a live hint's read must reach. A shared answer older than it would only
   * send the reader back for the same answer until it expires, so it is read again, once per
   * checkpoint for every reader of that hint. An answer still short of it is shared only until they
   * ask again. `answers`: a body that is not what was asked is not
   * shared, so the next reader asks again. It goes by the URL alone, as every reader of one does.
   */
  async function readText(input: RequestInfo | URL, init?: RequestInit, at?: number, answers?: (body: unknown) => boolean, sharedFor?: number): Promise<MarketTextResponse> {
    const key = cacheKey(input, init);
    if (!key) return source(input, init);
    // Its own key: a page kept for the usual time is too old for this reader.
    const reply = await shared(sharedFor === undefined ? key : `${key}#for=${sharedFor}`, input, init, answers, undefined, sharedFor);
    if (at === undefined || reply.status !== 200 || !behind(reply.text, at)) return reply;
    return shared(`${key}#at=${at}`, input, init, answers, at, sharedFor);
  }

  return {
    origin: upstream.origin,
    readText,
    async fetch(input, init) {
      if (!cacheKey(input, init)) return upstream.fetch(input, init);
      const { status, text } = await readText(input, init);
      return new Response(text || null, {
        status,
        ...(status === 200 ? { headers: { "Content-Type": "application/json" } } : {}),
      });
    },
  };
}
