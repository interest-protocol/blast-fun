import { z } from "zod";

import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

import { AFTERMATH_TYPES } from "./contract.ts";

/** Aftermath's own read service. It holds what the chain can't list: histories, and a book in order. Nothing we sign comes from it. */
const BASE = "https://aftermath.finance/api/perpetuals";
const TIMEOUT_MS = 4_000;
const MOST_BYTES = 2 * 1_024 * 1_024;

export class AftermathReadError extends Error {
  override readonly name = "AftermathReadError";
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
const marketFunding = z.object({ history: z.array(z.object({ timestamp: atMs, longFundingRate: number })) });
const level = z.object({ size: number.nonnegative(), price: number.positive() });
const orderBooks = z.object({ orderbooks: z.array(z.object({ orderbook: z.object({ bids: z.array(level), asks: z.array(level) }) })).length(1) });
const positions = z.object({ accounts: z.array(z.object({ positions: z.array(z.object({
  marketId, collateralUsd: number, baseAssetAmount: number, bidsQuantity: number, asksQuantity: number, leverage: number.nullable(),
  pendingOrders: z.array(z.object({ orderId: whole, currentSize: whole, initialSize: whole })),
})) })).length(1) });
const prices = z.object({ marketsPrices: z.array(z.object({ marketId, markPrice: number.positive() })) });

export type OrderEvent = z.output<typeof orderEvents>["orders"][number];
export type FundingPayment = z.output<typeof collateralChanges>["collateralChanges"][number];
export type FundingRate = z.output<typeof marketFunding>["history"][number];
export type Book = z.output<typeof orderBooks>["orderbooks"][number]["orderbook"];
export type MarketEntry = z.output<typeof positions>["accounts"][number]["positions"][number];

/** Rows before a moment, newest first. `next` is null at the end. */
export type Page<Row> = Readonly<{ rows: readonly Row[]; next: number | null }>;
const PAGE = 100;

/**
 * One transaction makes many rows at one moment. The service's own next page starts after the last row's moment, so a
 * page that ends in the middle of one loses the rest. A full page therefore gives back its last moment, and asks for all
 * of it again. An account has at most 80 waiting orders in a market, so one moment doesn't fill a page by itself.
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
      throw new AftermathReadError(`Aftermath answered ${response.status} to ${path}.`);
    }
    const text = await readBoundedText(response, MOST_BYTES);
    if (text === null) throw new AftermathReadError(`Aftermath's answer to ${path} is too large.`);
    const parsed = schema.safeParse(JSON.parse(text));
    if (!parsed.success) throw new AftermathReadError(`Aftermath's answer to ${path} has another shape.`, { cause: parsed.error });
    return parsed.data;
  }

  return Object.freeze({
    async orderEvents(accountId: bigint, before: number | null, signal?: AbortSignal): Promise<Page<OrderEvent>> {
      const { orders } = await read("/account/order-history", {
        accountId: String(accountId), limit: PAGE, eventTypes: Object.keys(EVENTS), ...(before && { beforeTimestampCursor: before }),
      }, orderEvents, signal);
      return wholeMoments(orders, PAGE);
    },
    async fundingPayments(accountId: bigint, before: number | null, signal?: AbortSignal): Promise<Page<FundingPayment>> {
      const { collateralChanges: rows } = await read("/account/collateral-history", {
        accountId: String(accountId), limit: PAGE, eventTypes: ["SettledFunding"], ...(before && { beforeTimestampCursor: before }),
      }, collateralChanges, signal);
      return wholeMoments(rows, PAGE);
    },
    /** One point an hour, oldest first. The service gives at most 256 at a time. */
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
    /** The account in each market it uses, with its waiting orders. */
    async markets(accountId: bigint, signal?: AbortSignal): Promise<readonly MarketEntry[]> {
      return (await read("/accounts/positions", { accountIds: [String(accountId)] }, positions, signal)).accounts[0]!.positions;
    },
    async markPrices(markets: readonly string[], signal?: AbortSignal): Promise<ReadonlyMap<string, number>> {
      const { marketsPrices } = await read("/markets/prices", { marketIds: markets }, prices, signal);
      return new Map(marketsPrices.map(({ marketId: market, markPrice }) => [market, markPrice]));
    },
  });
}
export type AftermathApi = ReturnType<typeof createAftermathApi>;
