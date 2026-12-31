import { z } from "zod";

import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { CursorError } from "./cursor.ts";
import { candleQuery, type CandleRequest } from "./venue-history.ts";

/** A coin's place in the list of the coins closest to graduating. */
export const PAD_LIST_PLACE = /^[0-2]-[0-9]{0,19}-[0-9]{1,16}-0x[0-9a-f]{64}$/;

/**
 * Every Sui launchpad's coins in one shape, Blast's as pad `blast`, for the iPhone app (blast-infra's docs/api.md, "Every
 * launchpad's coins"). No page of blast.fun reads them. `launch_id` is the pad's own curve object; a new pad is only a
 * new name.
 */
const PAD_COIN_TYPES_MAX = 50;
/** A long query doesn't fit into a request. */
const PAD_COIN_TYPES_BYTES = 10_000;
const LISTS = {
  pad: z.string().regex(/^[a-z0-9]{1,32}$/),
  status: z.enum(["bonding", "graduated"]),
  sort: z.enum(["new", "volume", "active", "graduation"]),
  /** Text in a name or symbol, a whole coin type or launch id, or the address a coin type starts with. The best match comes first. */
  q: z.string().min(1).regex(/^\P{Cc}*$/u).refine((text) => new TextEncoder().encode(text).length <= 128),
  coin_type: z.string().regex(COIN_TYPE),
  /** The launchpads whose coins count before they graduate, `blast,suipump`. Graduated coins always do; without it, all do. */
  ungraduated: z.string().regex(/^[a-z0-9]{1,32}(,[a-z0-9]{1,32}){0,9}$/),
  /** What a wallet holds, in one read, between commas. A type that no launchpad launched is missing from the answer. No launchpad's coin has type arguments, so those are refused. */
  coin_types: z.string().refine((text) => {
    const types = text.split(",");
    return types.length <= PAD_COIN_TYPES_MAX && types.every((type) => COIN_TYPE.test(type)) && encodeURIComponent(text).length <= PAD_COIN_TYPES_BYTES;
  }),
  limit: z.string().regex(/^([1-9][0-9]?|100)$/),
  offset: z.string().regex(/^(0|[1-9][0-9]{0,5})$/),
  /** `next_cursor` of the page before, only with `sort=graduation`: coins overtake each other there, and an offset would leave some out. */
  cursor: z.string().regex(PAD_LIST_PLACE),
  /** With each coin's prices of the day, for a small chart in its row. */
  line: z.literal("1"),
} as const;
export const PAD_COINS_QUERY = Object.keys(LISTS) as readonly (keyof typeof LISTS)[];
export const PAD_PAGE_QUERY = ["limit", "before"] as const;

/** Blast's trades can have a fourth number. */
const TRADE_CURSOR = /^[0-9]{1,16}(?:-[0-9]{1,10}){2,3}$/;

function queryPath(path: string, values: ReadonlyMap<string, string>, shapes: Readonly<Record<string, z.ZodType>>): string {
  const params = new URLSearchParams();
  for (const [name, shape] of Object.entries(shapes)) {
    const value = values.get(name);
    if (value === undefined) continue;
    if (!shape.safeParse(value).success) throw new CursorError(`${name} is invalid`);
    params.set(name, value);
  }
  return params.size > 0 ? `${path}?${params}` : path;
}

export function padCoinsPath(values: ReadonlyMap<string, string>): string {
  if (values.has("coin_type") && values.has("coin_types")) throw new CursorError("coin_type and coin_types exclude each other");
  if (values.has("cursor") && (values.has("offset") || values.get("sort") !== "graduation")) throw new CursorError("cursor goes with sort=graduation and without offset");
  return queryPath("/v1/pads/coins", values, LISTS);
}

export function padCoinPath(launchId: string): string {
  if (!SUI_OBJECT_ID_PATTERN.test(launchId)) throw new CursorError("launch_id must be a canonical object id");
  return `/v1/pads/coins/${launchId}`;
}

export function padTradesPath(launchId: string, values: ReadonlyMap<string, string>): string {
  return queryPath(`${padCoinPath(launchId)}/trades`, values, { limit: LISTS.limit, before: z.string().regex(TRADE_CURSOR) });
}

export function padHoldersPath(launchId: string, values: ReadonlyMap<string, string>): string {
  return queryPath(`${padCoinPath(launchId)}/holders`, values, { limit: LISTS.limit });
}

export function padCandlesPath(launchId: string, request: CandleRequest): string {
  return `${padCoinPath(launchId)}/candles?${candleQuery(request)}`;
}

/** The trades of some wallets, newest first: a `POST` of {@link PadWalletTrades}. */
export const PAD_WALLET_TRADES_PATH = "/v1/pads/trades";
export const PAD_WALLETS_MAX = 500;
/** `limit` counts for each coin of `launch_ids`, at most 10. */
export type PadWalletTrades = Readonly<{ wallets: readonly string[]; launch_ids: readonly string[]; side: "buy"; limit: number }>;

const dollarsSchema = z.string().regex(/^[0-9]+(\.[0-9]+)?$/).nullable();

/** What this server reads of a coin; the app reads the whole answer. */
export const padCoinsSchema = z.object({
  coins: z.array(z.object({ pad: z.string(), launch_id: z.string().regex(SUI_OBJECT_ID_PATTERN), coin_type: z.string(), market_cap_usd: dollarsSchema })),
});
export type PadCoin = Readonly<z.infer<typeof padCoinsSchema>["coins"][number]>;

export const padTradesSchema = z.object({
  trades: z.array(z.object({
    cursor: z.string().regex(TRADE_CURSOR),
    launch_id: z.string(),
    timestamp_ms: z.number().int().nonnegative(),
    trader: z.string().nullable(),
    side: z.enum(["buy", "sell"]),
    coin_amount: z.string().regex(/^[0-9]+$/),
    amount_usd: dollarsSchema,
    market_cap_usd: dollarsSchema,
  })),
});
export type PadTrade = Readonly<z.infer<typeof padTradesSchema>["trades"][number]>;
