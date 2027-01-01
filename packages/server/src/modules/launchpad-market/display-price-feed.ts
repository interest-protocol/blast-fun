import {
  MARKET_STREAM_BUDGET,
  displayPriceSchema,
  displayPriceSnapshotSchema,
  type DisplayPrice,
  type DisplayPriceClock,
  type DisplayPriceFrame,
} from "@blast/core/modules/launchpad-contract/market-stream.ts";
import {
  deploymentMismatch,
  parseInfraProvenance,
  type ExpectedDeployment,
} from "@blast/core/modules/launchpad-contract/provenance.ts";
import {
  blastInfraApiKey,
  blastInfraFetch,
  blastInfraReadOrigin,
} from "@blast/core/modules/read-routing/blast-infra.ts";
import { createQuoteTypes } from "@blast/core/modules/social/contracts/create.ts";
import { readBoundedText } from "../../lib/web-security/request-body.ts";

/**
 * The coins that count toward a price limit: all but Create's quote coins. Every coin page prices its quote and
 * every tab shares those few rows, so the shared table keeps a row for each. Exact (normalized) strings only, so
 * the reserve stays at their count and one read still fits blast-infra's 128 coins.
 */
export function limitedPriceCoins(coins: Iterable<string>): string[] {
  return [...coins].filter((coin) => !createQuoteTypes().has(coin));
}

/**
 * The cap on one price answer. The longest one is 128 prices with every field at its limit, plus the provenance
 * block; `display-price-feed.test.ts` builds it and checks that it fits.
 */
export const DISPLAY_PRICE_MAX_BYTES = 128 * 1024;
/** What one `prices` event may spend on its rows: the stream's chunk limit less the event's own framing. */
const PRICE_EVENT_ROW_BYTES = MARKET_STREAM_BUDGET.maxChunkBytes - 256;

/** Splits prices into events within the chunk limit. Rows are ASCII, so a row's JSON length is its byte size. */
export function priceEvents(prices: readonly DisplayPrice[]): DisplayPrice[][] {
  const events: DisplayPrice[][] = [];
  let size = Infinity;
  for (const price of prices) {
    const bytes = JSON.stringify(price).length + 1;
    const current = events.at(-1);
    if (current && size + bytes <= PRICE_EVENT_ROW_BYTES && current.length < MARKET_STREAM_BUDGET.maxPriceCoinsPerClient) {
      current.push(price);
      size += bytes;
    } else {
      events.push([price]);
      size = bytes;
    }
  }
  return events;
}

export type DisplayPriceReader = (
  coins: readonly string[],
  signal: AbortSignal,
) => Promise<DisplayPriceFrame>;

export function committedDisplayPrices(expected: ExpectedDeployment): DisplayPriceReader {
  const origin = blastInfraReadOrigin();
  if (!origin) throw new Error("The display price feed requires the committed reader.");
  const fetchPrices = blastInfraFetch({
    infra: { origin, readOrigin: null, apiKey: blastInfraApiKey() },
  });
  const path = new URL("/v1/display-prices", origin);
  return async (coins, signal) => {
    const response = await fetchPrices(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ coins }),
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("The display price read failed.");
    }
    const text = await readBoundedText(response, DISPLAY_PRICE_MAX_BYTES, { signal });
    const snapshot = displayPriceSnapshotSchema.parse(JSON.parse(text ?? ""));
    const provenance = parseInfraProvenance(snapshot.provenance);
    if (deploymentMismatch(provenance, expected) || provenance.checkpoint === null) {
      throw new Error("The display price snapshot is from an unexpected deployment.");
    }
    return {
      checkpoint: provenance.checkpoint,
      checkpoint_ms: provenance.timestampMs ?? undefined,
      prices: snapshot.prices.flatMap((item) => {
        const price = displayPriceSchema.safeParse(item);
        if (!price.success || price.data.as_of_ms > provenance.observedAt) return [];
        const deadline = price.data.fresh_until_ms;
        if (deadline !== undefined && (provenance.timestampMs === null || provenance.timestampMs > deadline)) return [];
        return [price.data];
      }),
    };
  };
}

type Subscriber = {
  coins: readonly string[];
  send: (frame: DisplayPriceFrame) => void;
  status: (ready: readonly string[]) => void;
  missing: string;
  // Only a subscription change forgets the ordering baseline. A removal or failed read
  // changes delivery state so even an identical price is sent again on recovery.
  last: Map<string, { price: DisplayPrice | undefined; state: "delivered" | "removed" | "retry" }>;
};
/** One subscriber's handle: `update` changes its coins in place, so kept coins are not sent again. */
export type DisplayPriceSubscription = Readonly<{
  stop(): void;
  update(coins: readonly string[]): void;
}>;

const READ_INTERVAL_MS = 1_000;
/** A read that fails is tried again after a second, then twice as long each time up to this: one refusal passes at once, an outage is not hammered. */
const RETRY_MAX_MS = 10_000;

function priceChanged(previous: DisplayPrice, price: DisplayPrice): boolean {
  return price.as_of_ms !== previous.as_of_ms || price.usd_price !== previous.usd_price ||
    price.fresh_until_ms !== previous.fresh_until_ms || price.quote_as_of_ms !== previous.quote_as_of_ms ||
    price.quote_coin_type !== previous.quote_coin_type;
}

/** The hints process reads once for all subscribed rows, and sends only changed observations. */
export class DisplayPriceFeed {
  readonly #subscribers = new Set<Subscriber>();
  readonly #snapshot: DisplayPriceReader;
  #timer?: ReturnType<typeof setTimeout>;
  #read?: AbortController;
  #nextReadAt = 0;
  #failures = 0;
  #checkpoint = -1;
  #checkpointMs?: number;

  constructor(snapshot: DisplayPriceReader) {
    this.#snapshot = snapshot;
  }

  /** The newest read's checkpoint and its time, for the heartbeat. It stops moving when our data or the read does. */
  clock(): DisplayPriceClock | undefined {
    if (this.#checkpointMs === undefined) return;
    return { checkpoint: this.#checkpoint, checkpoint_ms: this.#checkpointMs, sent_ms: Date.now() };
  }

  #coins() {
    return new Set([...this.#subscribers].flatMap((subscriber) => subscriber.coins));
  }

  /**
   * Whether these coins fit the shared price table next to every current subscriber's. Quote coins fit, and so do
   * coins it already reads: a full table must not refuse those when a new quote coin takes a place of its own.
   */
  admits(coins: readonly string[]): boolean {
    const read = this.#coins();
    if (coins.every((coin) => read.has(coin))) return true;
    return new Set(limitedPriceCoins([...read, ...coins])).size <= MARKET_STREAM_BUDGET.maxPriceCoins - createQuoteTypes().size;
  }

  subscribe(coins: readonly string[], send: Subscriber["send"], status: Subscriber["status"]): DisplayPriceSubscription | undefined {
    if (!coins.length || !this.admits(coins)) return;
    const subscriber: Subscriber = { coins, send, status, missing: "", last: new Map() };
    this.#subscribers.add(subscriber);
    this.#schedule();
    return {
      stop: () => {
        this.#subscribers.delete(subscriber);
        if (this.#subscribers.size) return;
        clearTimeout(this.#timer);
        this.#timer = undefined;
        this.#read?.abort();
        this.#checkpoint = -1;
        this.#checkpointMs = undefined;
      },
      // The caller checked `admits` for the added coins; a dropped coin is sent again if it returns.
      update: (next) => {
        subscriber.coins = next;
        for (const coin of subscriber.last.keys()) if (!next.includes(coin)) subscriber.last.delete(coin);
      },
    };
  }

  #schedule(): void {
    if (this.#timer || this.#read || !this.#subscribers.size) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#sample();
    }, Math.max(0, this.#nextReadAt - performance.now()));
  }

  #coverage(subscriber: Subscriber, ready: (coin: string) => boolean): void {
    const missing = subscriber.coins.filter((coin) => !ready(coin)).join(",");
    if (missing === subscriber.missing) return;
    subscriber.missing = missing;
    subscriber.status(subscriber.coins.filter(ready));
  }

  #send(
    subscriber: Subscriber,
    frame: DisplayPriceFrame,
    requested: ReadonlySet<string>,
    current: ReadonlyMap<string, DisplayPrice>,
    progressed: boolean,
  ): void {
    const { coins, send, last } = subscriber;
    const removed: string[] = [];
    const changed = coins.flatMap((coin) => {
      // A subscription can change during the read. An unrequested coin is not a removal.
      if (!requested.has(coin)) return [];
      const price = current.get(coin);
      const entry = last.get(coin);
      const previous = entry?.price;
      if (!price) {
        if (entry?.state === "removed") return [];
        removed.push(coin);
        last.set(coin, { price: previous, state: "removed" });
        return [];
      }
      // A peg can yield to an older Pyth mark only at a later checkpoint with a deadline.
      if (previous && price.as_of_ms < previous.as_of_ms && (!progressed || price.fresh_until_ms === undefined)) return [];
      if (entry?.state === "delivered" && previous && !priceChanged(previous, price)) return [];
      last.set(coin, { price, state: "delivered" });
      return [price];
    });
    if (coins.every((coin) => requested.has(coin))) {
      this.#coverage(subscriber, (coin) => last.get(coin)?.state === "delivered");
    }
    // At most 20 coin types of 320 ASCII characters, separate from the price chunk budget.
    if (removed.length) send({ ...frame, prices: [], removed });
    for (const prices of priceEvents(changed)) send({ ...frame, prices });
  }

  #markUnavailable(): void {
    for (const subscriber of this.#subscribers) {
      // The tab may expire any row during an outage. Resend each on recovery
      // without losing the source-time ordering of its last accepted observation.
      for (const entry of subscriber.last.values()) if (entry.state === "delivered") entry.state = "retry";
      this.#coverage(subscriber, () => false);
    }
  }

  async #sample(): Promise<void> {
    const read = new AbortController();
    this.#read = read;
    let delay = READ_INTERVAL_MS;
    try {
      const requested = this.#coins();
      const frame = await this.#snapshot([...requested], AbortSignal.any([
        read.signal,
        AbortSignal.timeout(3_000),
      ]));
      this.#failures = 0;
      if (read.signal.aborted || frame.checkpoint < this.#checkpoint) return;
      const progressed = frame.checkpoint > this.#checkpoint;
      this.#checkpoint = frame.checkpoint;
      this.#checkpointMs = frame.checkpoint_ms;
      const current = new Map(frame.prices.map((price) => [price.coin_type, price]));
      for (const subscriber of this.#subscribers) {
        this.#send(subscriber, frame, requested, current, progressed);
      }
    } catch {
      if (!read.signal.aborted) {
        delay = Math.min(READ_INTERVAL_MS * 2 ** this.#failures++, RETRY_MAX_MS);
        this.#markUnavailable();
      }
    } finally {
      this.#read = undefined;
      this.#nextReadAt = performance.now() + delay;
      this.#schedule();
    }
  }
}
