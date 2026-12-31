import { z } from "zod";

import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { CursorError } from "./cursor.ts";
import { candleQuery, type CandleRequest } from "./venue-history.ts";

/** A coin's place in the list of the coins closest to graduating. */
export const PAD_LIST_PLACE = /^[0-2]-[0-9]{0,19}-[0-9]{1,16}-0x[0-9a-f]{64}$/;

/**
 * Every Sui launchpad's coins in one shape, Blast's as pad `blast`, for the iPhone app and the coin page's table (blast-infra's docs/api.md,
 * "Every launchpad's coins"). A page of blast.fun asks for `pad=blast`: the other pads' coins are not shown there (Jose, 2026-12-30). `launch_id` is the pad's own curve object; a new pad is only a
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
  /** The wallet that launched the coins. */
  creator: z.string().regex(SUI_OBJECT_ID_PATTERN),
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

/** Blast's trades can have a fourth number. */
const TRADE_CURSOR = /^[0-9]{1,16}(?:-[0-9]{1,10}){2,3}$/;
/** No longer than a number keeps exactly. */
const MILLIS = z.string().regex(/^(0|[1-9][0-9]{0,14})$/);
const ORDER = z.enum(["desc", "asc"]);

const TRADES = {
  limit: z.string().regex(/^([1-9][0-9]?|1[0-9]{2}|200)$/),
  before: z.string().regex(TRADE_CURSOR),
  side: z.enum(["buy", "sell"]),
  /** In one spelling, so that viewers who pick the same size share an answer. */
  min_usd: z.string().regex(/^[1-9][0-9]{0,8}$/),
  /** Milliseconds, both included. */
  from: MILLIS,
  to: MILLIS,
  trader: z.string().regex(SUI_OBJECT_ID_PATTERN),
  label: z.enum(["dev", "whale", "sniper", "top_trader"]),
} as const;
export const PAD_TRADES_QUERY = Object.keys(TRADES) as readonly (keyof typeof TRADES)[];

const HOLDERS = {
  sort: z.enum(["balance", "value", "profit", "profit_bps", "avg_buy", "bought", "sold", "held_since", "last_action"]),
  order: ORDER,
  pnl: z.enum(["profit", "loss"]),
  /** What a holder did in the last seven days. */
  trend: z.enum(["buying", "selling", "holding"]),
  label: z.enum(["dev", "sniper", "top_trader"]),
  limit: LISTS.limit,
  offset: LISTS.offset,
} as const;
export const PAD_HOLDERS_QUERY = Object.keys(HOLDERS) as readonly (keyof typeof HOLDERS)[];

const TRADERS = {
  period: z.enum(["24h", "7d", "all"]),
  sort: z.enum(["profit", "realized", "bought", "sold"]),
  order: ORDER,
  /** Adds this wallet's own row and rank, wherever it stands. */
  wallet: z.string().regex(SUI_OBJECT_ID_PATTERN),
  limit: LISTS.limit,
  offset: LISTS.offset,
} as const;
export const PAD_TRADERS_QUERY = Object.keys(TRADERS) as readonly (keyof typeof TRADERS)[];

/**
 * The only launchpad whose coins the coin page's own reads answer for: a list filtered or in another order, top traders, one wallet, a
 * wallet's launches, and the lists of who you follow. The others get their own release (Jose, 2026-12-30), and until then blast-infra
 * answers 404 for their coins here. The iPhone app's plain pages (`limit`, `before`) go on for every launchpad.
 */
const SHOWN = { pad: "blast" } as const;
const PLAIN = new Set(["limit", "before"]);

/** Whether a coin's trades or holders are asked for by what blast-infra's ledger of wallets knows. */
export function asksLedger(values: ReadonlyMap<string, string>): boolean {
  return [...values.keys()].some((name) => !PLAIN.has(name));
}

/** Whether the holders asked for are the largest ones, in the words of a query: blast-infra lists those also while its ledger is too far back. */
export function asksLargest(values: ReadonlyMap<string, string>): boolean {
  return ["balance", "value"].includes(values.get("sort") ?? "balance") && (values.get("order") ?? "desc") === "desc"
    && !["pnl", "trend", "label"].some((name) => values.has(name));
}

function checked(values: ReadonlyMap<string, string>, shapes: Readonly<Record<string, z.ZodType>>): [string, string][] {
  return Object.entries(shapes).flatMap(([name, shape]): [string, string][] => {
    const value = values.get(name);
    if (value === undefined) return [];
    if (!shape.safeParse(value).success) throw new CursorError(`${name} is invalid`);
    return [[name, value]];
  });
}

function queryPath(path: string, values: ReadonlyMap<string, string>, shapes: Readonly<Record<string, z.ZodType>>, shown = false): string {
  const params = new URLSearchParams([...checked(values, shapes), ...(shown ? Object.entries(SHOWN) : [])]);
  return params.size > 0 ? `${path}?${params}` : path;
}

export function padCoinsPath(values: ReadonlyMap<string, string>): string {
  if (values.has("coin_type") && values.has("coin_types")) throw new CursorError("coin_type and coin_types exclude each other");
  if (values.has("cursor") && (values.has("offset") || values.get("sort") !== "graduation")) throw new CursorError("cursor goes with sort=graduation and without offset");
  if (!values.has("creator")) return queryPath("/v1/pads/coins", values, LISTS);
  // A page's cursor there names its last coin, also one that this site shows nowhere.
  if (values.get("sort") === "graduation") throw new CursorError("creator goes without sort=graduation");
  const { pad = SHOWN.pad, ...asked } = Object.fromEntries(values);
  if (pad !== SHOWN.pad) throw new CursorError("creator is answered for Blast's coins alone");
  return queryPath("/v1/pads/coins", new Map(Object.entries(asked)), LISTS, true);
}

export function padCoinPath(launchId: string): string {
  if (!SUI_OBJECT_ID_PATTERN.test(launchId)) throw new CursorError("launch_id must be a canonical object id");
  return `/v1/pads/coins/${launchId}`;
}

export function padTradesPath(launchId: string, values: ReadonlyMap<string, string>): string {
  return queryPath(`${padCoinPath(launchId)}/trades`, values, TRADES, asksLedger(values));
}

export function padHoldersPath(launchId: string, values: ReadonlyMap<string, string>): string {
  return queryPath(`${padCoinPath(launchId)}/holders`, values, HOLDERS, asksLedger(values));
}

/** Who made the most of a coin in a period. */
export function padTradersPath(launchId: string, values: ReadonlyMap<string, string>): string {
  return queryPath(`${padCoinPath(launchId)}/traders`, values, TRADERS, true);
}

/** One wallet in one coin, for all time. */
export function padWalletPath(launchId: string, address: string): string {
  if (!SUI_OBJECT_ID_PATTERN.test(address)) throw new CursorError("address must be a canonical address");
  return `${padCoinPath(launchId)}/wallets/${address}?${new URLSearchParams(SHOWN)}`;
}

export function padCandlesPath(launchId: string, request: CandleRequest): string {
  return `${padCoinPath(launchId)}/candles?${candleQuery(request)}`;
}

/** The trades of some wallets, newest first: a `POST` of {@link PadWalletTrades}. */
export const PAD_WALLET_TRADES_PATH = "/v1/pads/trades";
export const PAD_WALLETS_MAX = 500;
/** `limit` counts for each coin of `launch_ids`, at most 10. */
export type PadWalletTrades = Readonly<{ wallets: readonly string[]; launch_ids: readonly string[]; side: "buy"; limit: number }>;

/** The lists of one coin that can be read for some wallets alone, with the query keys of the same list for everybody. */
export const PAD_AMONG = {
  trades: TRADES,
  holders: HOLDERS,
  traders: TRADERS,
} as const;
export type PadAmong = keyof typeof PAD_AMONG;
/** blast-infra reads these from a JSON body as numbers. */
const NUMBERS = new Set(["limit", "offset", "from", "to"]);

/** A wallet of somebody's, and the time from which its trades are said to be theirs. */
export type PadWallet = Readonly<{ address: string; fromMs: number }>;

/**
 * One coin's trades, holders or top traders among `wallets` alone, in the list's own shape: a `POST`, as so many wallets don't fit a query.
 * blast-infra leaves out the trades from before `fromMs` itself, so that `next_before` never names one.
 */
export function padAmongRead(list: PadAmong, launchId: string, wallets: readonly PadWallet[], values: ReadonlyMap<string, string>): Readonly<{ path: string; body: string }> {
  const coin = padCoinPath(launchId);
  const asked = Object.fromEntries(checked(values, PAD_AMONG[list]).map(([name, value]) => [name, NUMBERS.has(name) ? Number(value) : value]));
  const among = { ...asked, ...SHOWN, wallets: wallets.map(({ address }) => address) };
  return list === "trades"
    ? { path: PAD_WALLET_TRADES_PATH, body: JSON.stringify({ ...among, since: wallets.map(({ fromMs }) => fromMs), launch_ids: [launchId] }) }
    : { path: `${coin}/${list}`, body: JSON.stringify(among) };
}

/** What anybody sees of a trade on the chain. The rest of a row says what its wallet held or made. */
const PLAIN_TRADE = new Set([
  "cursor", "launch_id", "timestamp_ms", "digest", "venue", "trader", "side", "quote_amount", "coin_amount", "fee", "price", "amount_usd", "market_cap_usd",
]);

/** Whether a list asked for by `label` says of its people what they hold or made. Every label does: also `whale` tells how much somebody has. */
export function tellsOfWallets(list: PadAmong, label: string | null): boolean {
  return list !== "trades" || label !== null;
}

/** `row` of a trade by someone who keeps their portfolio to themselves. A field that blast-infra adds later stays out too. */
export function plainPadTrade(row: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return { ...Object.fromEntries(Object.entries(row).map(([name, value]) => [name, PLAIN_TRADE.has(name) ? value : null])), labels: [] };
}

const FIGURE = z.string().nullable();
/** What a wallet made, or a trade of its: every figure is there, and all are `null` unless its history is known. */
const sure = <Name extends string>(...figures: readonly Name[]) =>
  z.looseObject({ history_known: z.boolean().nullable(), ...(Object.fromEntries(figures.map((name) => [name, FIGURE])) as Record<Name, typeof FIGURE>) })
    .refine((row) => row.history_known === true || figures.every((name) => (row as Record<string, unknown>)[name] === null));
/** Whose the figures are, and what it holds: that is `null` for a coin whose balances are not known. */
const WALLET = z.looseObject({ address: z.string().regex(SUI_OBJECT_ID_PATTERN), balance: FIGURE });
const MADE = sure("realized_usd", "unrealized_usd", "profit_usd", "profit_bps").and(WALLET);
/** What a wallet's coins cost it is told where it holds them, not in a ranking. */
const HELD = MADE.and(sure("cost_usd"));
const TRADE = sure("gain_usd", "realized_usd").and(z.looseObject({ trader: z.string().nullable(), timestamp_ms: z.number() }));
/** What each order of the top traders goes by: a wallet without it has no rank there. */
const RANKED_BY = { profit: "profit_usd", realized: "realized_usd", bought: "bought_usd", sold: "sold_usd" } as const;
const ranked = (sort: string) => {
  const by = RANKED_BY[TRADERS.sort.safeParse(sort).data ?? "profit"];
  return MADE.and(sure("held_bps")).and(z.looseObject({ rank: z.number().nullable(), [by]: FIGURE }))
    .refine((row) => row.rank === null || typeof (row as Record<string, unknown>)[by] === "string");
};

export type PadLedgerList = PadAmong | "wallet";
const ledgerRows = {
  trades: () => ({ trades: z.array(TRADE) }),
  /** `null` for a coin whose balances are not known. */
  holders: () => ({ holders: z.array(HELD).nullable() }),
  traders: (sort: string) => ({ traders: z.array(ranked(sort)), wallet: ranked(sort).nullable() }),
  wallet: () => ({ wallet: HELD.and(sure("held_bps")).nullable() }),
} as const satisfies Record<PadLedgerList, (sort: string) => z.ZodRawShape>;

export type PadLedgerPage = Readonly<{ wallets_checkpoint: number | null; [field: string]: unknown }>;
const page = <Checkpoint extends z.ZodType>(checkpoint: Checkpoint, list: PadLedgerList, sort: string) => z.looseObject({ wallets_checkpoint: checkpoint, ...ledgerRows[list](sort) });
const CHECKPOINT = z.number().int().nonnegative();
/** What a coin whose balances are not known has for its holders. No ledger comes into it. */
const NOBODY_KNOWN = z.looseObject({ wallets_checkpoint: CHECKPOINT.nullable(), holders: z.null() });
/**
 * `body` when it is `list` in the order of `sort`, from a reader whose ledger of wallets is up to date: it says how far that goes, and
 * tells no profit or rank it is not sure of. One whose ledger is too far back says `null` there. An older reader takes a filter it doesn't
 * know for none and answers with everybody's rows, without `wallets_checkpoint`. Neither is the list asked for, so both are `null` here.
 */
export function padLedgerPage(list: PadLedgerList, body: unknown, sort = "profit"): PadLedgerPage | null {
  return (page(CHECKPOINT, list, sort).safeParse(body).data ?? (list === "holders" ? NOBODY_KNOWN.safeParse(body).data : undefined)) ?? null;
}

/** What a reader that knows of no ledger says of a row: there anything else is `null`, or not there. */
const PLAIN_ROWS = { trades: PLAIN_TRADE, holders: new Set(["address", "balance", "share_bps"]) } as const;
const plainRow = (fields: ReadonlySet<string>) =>
  z.record(z.string(), z.unknown()).refine((row) => Object.entries(row).every(([name, value]) => fields.has(name) || value === null));

/** What is known of a holder without the ledger: also what the coins are worth now, and the exchange or router an address is. */
const UNREAD_ROWS = { trades: PLAIN_TRADE, holders: new Set([...PLAIN_ROWS.holders, "value_usd", "service"]) } as const;
/** A row of a reader whose ledger is too far back: it says of nothing else that it is so. */
const unreadRow = (fields: ReadonlySet<string>) => z.record(z.string(), z.unknown()).refine((row) => Object.entries(row).every(([name, value]) =>
  fields.has(name) || value === null || value === false || (Array.isArray(value) && value.length === 0)));

/**
 * Whether `body` is a list that is there without the ledger too, from a reader that knows of one: its checkpoint can be `null`. For
 * `oneCoin` that is a ledger too far back, and the rows say nothing of what their wallets did. A list of several coins never has one.
 */
function isPadList(list: keyof typeof UNREAD_ROWS, body: unknown, oneCoin = true): boolean {
  const { data } = page(CHECKPOINT.nullable(), list, "profit").safeParse(body);
  if (!data) return false;
  return !oneCoin || data.wallets_checkpoint !== null || z.array(unreadRow(UNREAD_ROWS[list])).nullable().safeParse(data[list]).success;
}

/** Whether `body` is a plain page of a reader that knows of no ledger: it says nothing of what its wallets hold or made. */
function isPlainPage(list: keyof typeof PLAIN_ROWS, body: unknown): boolean {
  return z.looseObject({ wallets_checkpoint: z.undefined().optional(), [list]: z.array(plainRow(PLAIN_ROWS[list])).nullable() }).safeParse(body).success;
}

/**
 * Whether `body` is the coin's `list` asked for by `values`. Only a plain page (`limit`, `before`) can come from a reader that knows of no
 * ledger, and one that knows of it is held to its word there too.
 */
export function answersPadList(list: PadAmong, values: ReadonlyMap<string, string>, body: unknown): boolean {
  if (list === "traders") return padLedgerPage(list, body, values.get("sort")) !== null;
  if (!asksLedger(values)) return isPlainPage(list, body) || isPadList(list, body);
  return list === "holders" && asksLargest(values) ? isPadList(list, body) : padLedgerPage(list, body) !== null;
}

/** Whether a list holds Blast's coins of `creator` alone. A reader that knows the filter names it; an older one answers with everybody's. */
export function padCoinsOf(creator: string, body: unknown): boolean {
  return z.object({ creator: z.literal(creator), coins: z.array(z.object({ pad: z.literal(SHOWN.pad), creator: z.literal(creator) })) }).safeParse(body).success;
}

/** Whether a read is of one wallet that its reader names: nobody else asks for it, so no answer of it is kept or shared. */
export function namesWallet(url: URL): boolean {
  if (!url.pathname.startsWith("/v1/pads/coins/")) return false;
  return url.pathname.includes("/wallets/") || url.searchParams.has("trader") || url.searchParams.has("wallet");
}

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

/** Whether `body` is the trades that `asked` names, and no other coin's, wallet's or side's: any reader's answer, held to its word like a page. */
export function answersPadWalletTrades(asked: PadWalletTrades, body: unknown): boolean {
  const { data } = padTradesSchema.safeParse(body);
  if (!data || !(isPlainPage("trades", body) || isPadList("trades", body, asked.launch_ids.length === 1))) return false;
  const [wallets, coins] = [new Set<string | null>(asked.wallets), new Set(asked.launch_ids)];
  return data.trades.every((trade) => wallets.has(trade.trader) && coins.has(trade.launch_id) && trade.side === asked.side);
}
