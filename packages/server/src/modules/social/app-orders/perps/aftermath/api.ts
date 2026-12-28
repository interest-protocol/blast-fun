import { z } from "zod";

import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

import { AFTERMATH_TYPES } from "@blast/core/modules/perps/aftermath/contract.ts";

/** Aftermath's own read service. It holds what the chain can't list: histories, and a book in order. Nothing we sign comes from it. */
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
/** The service writes whole numbers of the chain as `123n`. */
const whole = z.string().regex(/^\d{1,39}n$/).transform((text) => BigInt(text.slice(0, -1)));
const side = z.union([z.literal(0), z.literal(1)]).transform((value) => (value === 0 ? "buy" : "sell"));

const EVENTS = { PostedOrder: "placed", CanceledOrder: "cancelled", FilledTakerOrder: "filled", FilledMakerOrder: "filled" } as const;
const eventType = (name: string) => `${AFTERMATH_TYPES}::events::${name}`;
const eventOf = new Map(Object.entries(EVENTS).map(([name, event]) => [eventType(name), event]));

const orderEvents = z.object({ orders: z.array(z.object({
  timestamp: atMs, txDigest: z.string(), marketId, side, size: number.nonnegative(), price: number.nonnegative(),
  eventType: z.string().transform((name, context) => {
    const event = eventOf.get(name);
    if (!event) context.addIssue({ code: "custom", message: "an unknown event" });
    return event ?? z.NEVER;
  }),
  orderId: z.string().regex(/^\d{1,39}$/).nullable(), pnl: number.nullable(), fees: number.nullable(),
})) });
const collateralChanges = z.object({ collateralChanges: z.array(z.object({
  timestamp: atMs, txDigest: z.string(), eventType: z.literal(eventType("SettledFunding")), marketId, collateralChangeUsd: number,
})) });
/** What the venue itself closed. The history tells only the money of it. */
const FORCED = { LiquidatedPosition: "liquidated", PerformedADL: "reduced_by_venue" } as const;
const forcedOf = new Map(Object.entries(FORCED).map(([name, end]) => [eventType(name), end]));
const forcedCloses = z.object({ collateralChanges: z.array(z.object({
  timestamp: atMs, txDigest: z.string(), marketId, collateralChangeUsd: number,
  eventType: z.string().transform((name, context) => {
    const end = forcedOf.get(name);
    if (!end) context.addIssue({ code: "custom", message: "an unknown event" });
    return end ?? z.NEVER;
  }),
  fees: z.object({ netFeesUsd: number, /** Whoever liquidated somebody else gets this. */ liqor_fees_usd: number.optional() }).nullish(),
})) });
const marketFunding = z.object({ history: z.array(z.object({ timestamp: atMs, longFundingRate: number })) });
const level = z.object({ size: number.nonnegative(), price: number.positive() });
const orderBooks = z.object({ orderbooks: z.array(z.object({ orderbook: z.object({ bids: z.array(level), asks: z.array(level) }) })).length(1) });
const positions = z.object({ accounts: z.array(z.object({ accountId: whole, positions: z.array(z.object({
  marketId, collateralUsd: number, baseAssetAmount: number, bidsQuantity: number, asksQuantity: number, leverage: number.nullable(),
  pendingOrders: z.array(z.object({ orderId: whole, currentSize: whole, initialSize: whole }).refine(({ currentSize, initialSize }) => currentSize > 0n && currentSize <= initialSize)),
})) })) });
const dayStats = z.object({ marketsStats: z.array(z.object({ volumeUsd: number.nonnegative(), priceChangePercentage: number })) });
const markets = z.object({ marketDatas: z.array(z.object({ market: z.object({ objectId: marketId }), metadata: z.object({ image: z.url({ protocol: /^https$/ }) }).nullish() })) });
const candles = z.object({ candles: z.array(z.object({ timestamp: atMs, open: number.positive(), high: number.positive(), low: number.positive(), close: number.positive(), volume: number.nonnegative() })) });
const prices = z.object({ marketsPrices: z.array(z.object({ marketId, markPrice: number.positive() })) });

export type OrderEvent = z.output<typeof orderEvents>["orders"][number];
export type FundingPayment = z.output<typeof collateralChanges>["collateralChanges"][number];
export type ForcedClose = z.output<typeof forcedCloses>["collateralChanges"][number];
export type FundingRate = z.output<typeof marketFunding>["history"][number];
export type Book = z.output<typeof orderBooks>["orderbooks"][number]["orderbook"];
export type DayStats = z.output<typeof dayStats>["marketsStats"][number];
export type ApiCandle = z.output<typeof candles>["candles"][number];
export type MarketEntry = z.output<typeof positions>["accounts"][number]["positions"][number];

/** Rows before a moment, newest first. `next` is null at the end. */
export type Page<Row> = Readonly<{ rows: readonly Row[]; next: number | null }>;
/** The most the service gives. The largest transaction of ours cancels 200 orders. */
const PAGE = 256;
/** The service takes 1,000 requests in 10 seconds from us, so people who look at the same moment share one. It allows 3,000 accounts times markets, of its 87. */
const TOGETHER = 30;
const TOGETHER_MS = 40;
/** The service refuses candles over a longer time. */
const YEAR_MS = 365 * 86_400_000;

/**
 * One transaction makes many rows at one moment. The service's own next page starts after the last row's moment, so a
 * page that ends in the middle of one loses the rest. A full page therefore gives back its last moment, and asks for all
 * of it again. An account has at most 80 waiting orders in a market, so one moment doesn't fill a page by itself unless many markets are emptied at once.
 */
export function wholeMoments<Row extends Readonly<{ timestamp: number }>>(rows: readonly Row[], limit: number): Page<Row> {
  const last = rows.at(-1);
  if (!last || rows.length < limit) return { rows, next: null };
  const complete = rows.filter(({ timestamp }) => timestamp > last.timestamp);
  return complete.length > 0 ? { rows: complete, next: last.timestamp + 1 } : { rows, next: last.timestamp };
}

export function createAftermathApi(transport: typeof fetch = boundedFetch(TIMEOUT_MS)) {
  async function read<Schema extends z.ZodType>(path: string, body: Readonly<Record<string, unknown>>, schema: Schema, signal?: AbortSignal): Promise<z.output<Schema>> {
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

  const positionsOf = async (accounts: readonly bigint[]) => new Map((await read("/accounts/positions", { accountIds: accounts.map(String) }, positions)).accounts.map((each) => [each.accountId, each.positions]));
  type Asked = PromiseWithResolvers<readonly MarketEntry[]>;
  let asked = new Map<bigint, Asked>();
  async function answer(group: ReadonlyMap<bigint, Asked>): Promise<void> {
    try {
      const found = await positionsOf([...group.keys()]);
      for (const [account, { resolve, reject }] of group) {
        const own = found.get(account);
        if (own) resolve(own);
        else reject(new AftermathReadError("Aftermath left out an account."));
      }
    } catch (error) {
      // An account that the service doesn't know yet, made a second ago, fails everybody's request.
      if (group.size > 1 && error instanceof AftermathReadError && error.status === 404) await Promise.all([...group].map((one) => answer(new Map([one]))));
      else for (const { reject } of group.values()) reject(error);
    }
  }
  function send(): void {
    const group = asked;
    asked = new Map();
    if (group.size > 0) void answer(group);
  }

  return Object.freeze({
    async orderEvents(accountId: bigint, before: number | null, signal?: AbortSignal, eventTypes: readonly (keyof typeof EVENTS)[] = Object.keys(EVENTS) as (keyof typeof EVENTS)[]): Promise<Page<OrderEvent>> {
      const { orders } = await read("/account/order-history", {
        accountId: String(accountId), limit: PAGE, eventTypes, ...(before && { beforeTimestampCursor: before }),
      }, orderEvents, signal);
      return wholeMoments(orders, PAGE);
    },
    async fundingPayments(accountId: bigint, before: number | null, signal?: AbortSignal): Promise<Page<FundingPayment>> {
      const { collateralChanges: rows } = await read("/account/collateral-history", {
        accountId: String(accountId), limit: PAGE, eventTypes: ["SettledFunding"], ...(before && { beforeTimestampCursor: before }),
      }, collateralChanges, signal);
      return wholeMoments(rows, PAGE);
    },
    async forcedCloses(accountId: bigint, before: number | null, signal?: AbortSignal): Promise<Page<ForcedClose>> {
      const { collateralChanges: rows } = await read("/account/collateral-history", {
        accountId: String(accountId), limit: PAGE, eventTypes: Object.keys(FORCED), ...(before && { beforeTimestampCursor: before }),
      }, forcedCloses, signal);
      return wholeMoments(rows, PAGE);
    },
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
    /** The account in each market it uses, with its waiting orders. Asked together with other people's, so no one caller can stop it. */
    markets(accountId: bigint): Promise<readonly MarketEntry[]> {
      const already = asked.get(accountId);
      if (already) return already.promise;
      const mine: Asked = Promise.withResolvers();
      asked.set(accountId, mine);
      if (asked.size === TOGETHER) send();
      else if (asked.size === 1) setTimeout(send, TOGETHER_MS);
      return mine.promise;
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
    async markPrices(markets: readonly string[], signal?: AbortSignal): Promise<ReadonlyMap<string, number>> {
      const { marketsPrices } = await read("/markets/prices", { marketIds: markets }, prices, signal);
      return new Map(marketsPrices.map(({ marketId: market, markPrice }) => [market, markPrice]));
    },
  });
}
export type AftermathApi = ReturnType<typeof createAftermathApi>;
