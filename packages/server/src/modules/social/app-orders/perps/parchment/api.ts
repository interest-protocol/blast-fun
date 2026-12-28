import { z } from "zod";

import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";

/** Parchment's public reads. They need no key and sign nothing. Whole numbers come as `"123n"`. */
const BASE = "https://api.parchment.trade/api/parchment";
const MAX_BYTES = 4_000_000;

const whole = z.string().regex(/^-?\d+n$/).transform((text) => BigInt(text.slice(0, -1)));
const count = whole.transform(Number);

const marketSchema = z.object({
  marketId: z.string(), symbol: z.string(), status: count, enabled: z.boolean(), delisted: z.boolean(), opensPaused: z.boolean(), closesPaused: z.boolean(),
  oracleKilled: z.boolean(), paramsStale: z.boolean(), sessionState: z.string().nullable(), sessionEndsAtMs: count.nullable(),
  execFee: whole, openTakerFeeBps: whole, winFeeBps: whole, longOi: whole, shortOi: whole, maxLongOi: whole, maxShortOi: whole,
  longLockedExposure: whole, shortLockedExposure: whole, maxLongExposure: whole, maxShortExposure: whole,
  impact: z.object({ closeFeePpm: whole, deadbandPpm: whole, sizeCostFreeSkew: whole, sizeCostSkewScale: whole, sizeCostMaxPpm: whole, winCurveCPpm: whole }),
  risk: z.object({ bustBufferWad: whole, minLeverage: whole, maxLeverage: whole, minMargin: whole, minNotional: whole, maxPositionNotional: whole, maxTxNotional: whole, maxAccountNotional: whole }),
  timing: z.object({ minHoldMs: count }),
  price: z.object({ priceWad: whole.nullable(), timestampMs: count.nullable(), maxAgeMs: count, status: z.string() }),
});
/** A new market has gaps until Parchment has read it. It is left out, and the others stay. */
const marketsSchema = z.object({ markets: z.array(z.unknown()) }).transform(({ markets }) => markets.flatMap((market) => marketSchema.safeParse(market).data ?? []));
const statsSchema = z.object({
  markets: z.array(z.object({ marketId: z.string(), volume24h: whole, price24hAgoWad: whole.nullable(), openInterestLong: whole, openInterestShort: whole })),
});
const configSchema = z.object({
  packageId: z.string(), tradePackageId: z.string(), partialClose: z.boolean(), trim: z.object({ maxShareBps: whole }),
  longHoldFee: z.object({ enabled: z.boolean(), freeMs: count, maxExtraBps: whole, slopeBpsPerH: whole }),
  partialCloseMinSlice: z.object({ margin: whole, notional: whole }),
});
const sideSchema = z.object({ marketId: z.string(), isLong: z.boolean(), committed: whole, positions: count });
const payoutLimitsSchema = z.object({
  enabled: z.boolean(), poolCash: whole, sideBudget: whole, sides: z.array(sideSchema),
  params: z.object({ leverages: z.array(whole).min(1), multiplesBps: z.array(whole).min(1), poolShareBps: whole }),
});
const positionSchema = z.object({
  positionId: whole, accountId: z.string(), marketId: z.string(), isLong: z.boolean(), leverage: whole, margin: whole, notional: whole, winningExposure: whole,
  entryWad: whole, bustWad: whole, deadbandPpm: whole, sizeCostPpm: whole, winCurveCPpm: whole, closeFeePpm: whole, winFeeBps: whole, longHoldExtraBps: whole,
  openedAtMs: count, autoCloseAtMs: count.nullable(), status: z.string(),
});
const accountsSchema = z.object({ accounts: z.array(z.object({ accountId: z.string(), owner: z.string(), free: whole, openNotional: whole })) });
const positionsSchema = z.object({ positions: z.array(positionSchema), nextCursor: z.string().nullable() });
const ownLimitsSchema = z.object({ positions: z.array(z.object({ positionId: whole, maxPayoutLeft: whole })) });
const orderSchema = z.object({
  orderId: z.string(), accountId: z.string(), marketId: z.string(), kind: z.enum(["open", "close"]), positionId: whole.nullable(), status: z.string(), requestedMs: count, finalDigest: z.string().nullable(),
});
const ordersSchema = z.object({ orders: z.array(orderSchema), nextCursor: z.string().nullable() });
const opened = { positionId: whole, marketId: z.string(), isLong: z.boolean(), entryWad: whole, margin: whole, notional: whole, winFeeBps: whole, closeFeePpm: whole };
const closed = { positionId: whole, fee: whole, net: whole, queued: z.boolean(), builderAmount: whole, exitWad: whole.nullish(), exitKind: z.string().nullish() };
const historyRow = {
  id: whole, txDigest: z.string(), timestampMs: count, longHoldFee: whole.nullish(), triggerKind: z.string().nullish(), triggerPriceWad: whole.nullish(), triggerFiredAtMs: count.nullish(),
  payoutCap: z.object({ keeper: z.boolean() }).nullish(),
};
const historySchema = z.object({
  items: z.array(z.discriminatedUnion("kind", [
    z.object({ ...historyRow, kind: z.literal("deposit") }),
    z.object({ ...historyRow, kind: z.literal("withdraw") }),
    z.object({ ...historyRow, kind: z.literal("open"), payload: z.object(opened) }),
    z.object({ ...historyRow, kind: z.literal("close"), payload: z.object(closed) }),
    z.object({ ...historyRow, kind: z.literal("partial_close"), payload: z.object({ ...closed, notionalClosed: whole, marginClosed: whole, returned: whole, fees: whole.nullish() }) }),
    z.object({ ...historyRow, kind: z.literal("liquidate"), payload: z.object({ positionId: whole, exitWad: whole.nullish() }) }),
  ])), nextCursor: z.string().nullable(),
});
const queueSchema = z.object({ net: whole });
const candlesSchema = z.object({ candles: z.array(z.object({ timeMs: count, openWad: whole, highWad: whole, lowWad: whole, closeWad: whole })) });

export type ApiMarket = z.infer<typeof marketSchema>;
export type ApiPosition = z.infer<typeof positionSchema>;
export type ApiOrder = z.infer<typeof orderSchema>;
export type ApiHistoryRow = z.infer<typeof historySchema>["items"][number];
export type ApiConfig = z.infer<typeof configSchema>;
export type ApiPayoutLimits = z.infer<typeof payoutLimitsSchema>;
export type Resolution = "1m" | "5m" | "15m" | "1h" | "4h" | "1d";

export function createParchmentApi({ fetch = globalThis.fetch, now = Date.now }: Readonly<{ fetch?: typeof globalThis.fetch; now?: () => number }> = {}) {
  const bounded = boundedFetch(5_000, fetch);
  async function get<Value>(path: string, schema: z.ZodType<Value>): Promise<Value> {
    const response = await bounded(`${BASE}${path}`, { headers: { accept: "application/json" }, redirect: "error" });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Parchment answered ${response.status}.`);
    }
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new Error("Parchment's answer is too large.");
    return schema.parse(z.object({ data: z.unknown() }).parse(JSON.parse(text)).data);
  }
  /** One read of each kind at a time for everybody on this process. */
  function shared<Value>(ttlMs: number, entries = 1) {
    const cache = createReadCache<Value>(ttlMs, entries, now);
    return (key: string, load: () => Promise<Value>) => cache.read(key, load);
  }
  const [markets, stats, config, payoutLimits, candles] = [
    shared<readonly ApiMarket[]>(1_000), shared<z.infer<typeof statsSchema>["markets"]>(30_000), shared<ApiConfig>(60_000), shared<ApiPayoutLimits>(3_000),
    shared<z.infer<typeof candlesSchema>["candles"]>(5_000, 500),
  ];
  /** Every page, or an error: a list with a part missing would hide someone's position. */
  async function all<Item>(read: (cursor: string) => Promise<Readonly<{ items: readonly Item[]; next: string | null }>>): Promise<readonly Item[]> {
    const items: Item[] = [];
    let cursor = "";
    for (let page = 0; page < 10; page += 1) {
      const { items: found, next } = await read(cursor);
      items.push(...found);
      if (next === null) return items;
      cursor = `&cursor=${encodeURIComponent(next)}`;
    }
    throw new Error("Parchment's list doesn't end.");
  }

  return Object.freeze({
    markets: () => markets("", () => get("/markets", marketsSchema)),
    stats: () => stats("", async () => (await get("/markets/stats", statsSchema)).markets),
    config: () => config("", () => get("/config", configSchema)),
    payoutLimits: () => payoutLimits("", () => get("/payout-cap", payoutLimitsSchema)),
    candles: (marketId: string, resolution: Resolution, limit: number) =>
      candles(`${marketId}:${resolution}:${limit}`, async () => (await get(`/markets/${marketId}/candles?resolution=${resolution}&limit=${limit}`, candlesSchema)).candles),
    accounts: async (owner: string) => (await get(`/accounts/${owner}`, accountsSchema)).accounts,
    positions: (owner: string) => all(async (cursor) => {
      const { positions, nextCursor } = await get(`/accounts/${owner}/positions?limit=50${cursor}`, positionsSchema);
      return { items: positions, next: nextCursor };
    }),
    /** Everything the wallet ever did there, newest first. A position's opening is needed to understand its close, so it is read whole. */
    history: (owner: string) => all(async (cursor) => {
      const { items, nextCursor } = await get(`/accounts/${owner}/history?limit=1000${cursor}`, historySchema);
      return { items, next: nextCursor };
    }),
    /** The margin that a position had last, before it closed. While Parchment still lists it as open, a part that closed earlier may be missing here too. */
    async lastMargin(positionId: bigint): Promise<bigint> {
      const { position } = await get(`/positions/${positionId}`, z.object({ position: positionSchema.pick({ positionId: true, margin: true, status: true }) }));
      if (position.positionId !== positionId || position.status === "open") throw new Error("Parchment doesn't list this position as closed yet.");
      return position.margin;
    },
    pendingOrders: (owner: string) => all(async (cursor) => {
      const { orders, nextCursor } = await get(`/accounts/${owner}/orders?status=pending&limit=50${cursor}`, ordersSchema);
      return { items: orders, next: nextCursor };
    }),
    ownLimits: async (owner: string) => new Map((await get(`/accounts/${owner}/payout-cap`, ownLimitsSchema)).positions.map((limit) => [limit.positionId, limit.maxPayoutLeft])),
    /** A win that waits because the pool can't pay it yet. */
    waiting: async (owner: string) => (await get(`/accounts/${owner}/queue`, queueSchema)).net,
    order: async (orderId: string) => (await get(`/orders/${orderId}`, z.object({ order: orderSchema }))).order,
  });
}
export type ParchmentApi = ReturnType<typeof createParchmentApi>;
