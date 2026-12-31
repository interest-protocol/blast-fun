import { z } from "zod";

import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

import { OPEN_GATES, type VenueGates } from "../venue-limits.ts";

/** Aftermath's own read service. It holds what the chain can't list: histories, and a book in order. */
const BASE = "https://aftermath.finance/api/perpetuals";
const TIMEOUT_MS = 4_000;
const MOST_BYTES = 2 * 1_024 * 1_024;

export class AftermathReadError extends Error {
  override readonly name = "AftermathReadError";
  /** The service's answer, when it gave one. */
  readonly status: number | null;
  constructor(message: string, { status = null, ...options }: ErrorOptions & Readonly<{ status?: number | null }> = {}) {
    super(message, options);
    this.status = status;
  }
}

const number = z.number();
const atMs = z.number().int().positive();
const marketId = z.string().regex(/^0x[0-9a-f]{64}$/);
const marketFunding = z.object({ history: z.array(z.object({ timestamp: atMs, longFundingRate: number })) });
const level = z.object({ size: number.nonnegative(), price: number.positive() });
const orderBooks = z.object({ orderbooks: z.array(z.object({ orderbook: z.object({ bids: z.array(level), asks: z.array(level) }) })).length(1) });
const dayStats = z.object({ marketsStats: z.array(z.object({ volumeUsd: number.nonnegative(), priceChangePercentage: number })) });
const markets = z.object({ marketDatas: z.array(z.object({ market: z.object({ objectId: marketId }), metadata: z.object({ image: z.url({ protocol: /^https$/ }) }).nullish() })) });
const candles = z.object({ candles: z.array(z.object({ timestamp: atMs, open: number.positive(), high: number.positive(), low: number.positive(), close: number.positive(), volume: number.nonnegative() })) });
export type FundingRate = z.output<typeof marketFunding>["history"][number];
export type Book = z.output<typeof orderBooks>["orderbooks"][number]["orderbook"];
export type DayStats = z.output<typeof dayStats>["marketsStats"][number];
export type ApiCandle = z.output<typeof candles>["candles"][number];
/** The service refuses candles over a longer time. */
const YEAR_MS = 365 * 86_400_000;

export function createAftermathApi(transport: typeof fetch = boundedFetch(TIMEOUT_MS), gates: VenueGates = OPEN_GATES) {
  async function ask<Schema extends z.ZodType>(path: string, body: Readonly<Record<string, unknown>>, schema: Schema, signal?: AbortSignal): Promise<z.output<Schema>> {
    const response = await transport(BASE + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), redirect: "error", signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new AftermathReadError(`Aftermath answered ${response.status} to ${path}.`, { status: response.status });
    }
    const text = await readBoundedText(response, MOST_BYTES);
    if (text === null) throw new AftermathReadError(`Aftermath's answer to ${path} is too large.`);
    const parsed = schema.safeParse(JSON.parse(text));
    if (!parsed.success) throw new AftermathReadError(`Aftermath's answer to ${path} has another shape.`, { cause: parsed.error });
    return parsed.data;
  }

  /** Everything of one market's past is under `/market/`. */
  const read = <Schema extends z.ZodType>(path: string, body: Readonly<Record<string, unknown>>, schema: Schema, signal?: AbortSignal) =>
    (path.startsWith("/market/") ? gates.history : gates.now)(() => ask(path, body, schema, signal));

  return Object.freeze({
    /** One point an hour, oldest first, in dollars for each coin of a long. The service gives at most 256 at a time. */
    async marketFunding(market: string, fromMs: number, toMs: number, signal?: AbortSignal): Promise<readonly FundingRate[]> {
      const span = 240 * 3_600_000;
      const starts = Array.from({ length: Math.ceil((toMs - fromMs) / span) }, (_, part) => fromMs + part * span);
      const parts = await Promise.all(starts.map((start) => read("/market/funding-history", {
        marketId: market, fromTimestamp: start, toTimestamp: Math.min(start + span, toMs) - 1, limit: 256,
      }, marketFunding, signal)));
      return parts.flatMap(({ history }) => history);
    },
    async book(market: string, signal?: AbortSignal): Promise<Book> {
      return (await read("/markets/orderbooks", { marketIds: [market] }, orderBooks, signal)).orderbooks[0]!.orderbook;
    },
    /** The last 24 hours of each market. The answer has no names, only the order that was asked. */
    async dayStats(ids: readonly string[], signal?: AbortSignal): Promise<ReadonlyMap<string, DayStats>> {
      const { marketsStats } = await read("/markets/24hr-stats", { marketIds: ids }, dayStats, signal);
      if (marketsStats.length !== ids.length) throw new AftermathReadError("Aftermath left out a market.");
      return new Map(ids.map((id, index) => [id, marketsStats[index]!]));
    },
    async pictures(ids: readonly string[], signal?: AbortSignal): Promise<ReadonlyMap<string, string>> {
      const { marketDatas } = await read("/markets", { marketIds: ids }, markets, signal);
      return new Map(marketDatas.flatMap(({ market, metadata }) => (metadata ? [[market.objectId, metadata.image] as const] : [])));
    },
    /** Of the order book's middle price, oldest first, a year at most. */
    async candles(market: string, resolution: string, fromMs: number, toMs: number, signal?: AbortSignal): Promise<readonly ApiCandle[]> {
      return (await read("/market/candle-history", { marketId: market, resolution, fromTimestamp: Math.max(fromMs, toMs - YEAR_MS), toTimestamp: toMs }, candles, signal)).candles;
    },
  });
}
export type AftermathApi = ReturnType<typeof createAftermathApi>;
