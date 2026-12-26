import { normalizeStructTag } from "@mysten/sui/utils";
import { z } from "zod";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { COIN_TYPE } from "@blast/core/lib/sui/ids.ts";
import type { RoutePath } from "@blast/core/modules/backend-api/route-path.ts";
import { MIGRATOR_POOL_KEY, type MigratorVenue } from "@blast/core/modules/launchpad-contract/venues.ts";
import { coinCatalogSlot } from "./coin-catalog-slot.ts";

/**
 * The coins Blast lists. There is no coin in this file: blast-infra keeps the one list (`deploy/coins.mainnet.toml`) and
 * publishes it as `chain_read_v1.listed_coins`, one row per coin.
 *
 * Each process holds one catalog. The API and the workers read it from the database, the website gets it from the
 * API and hands it to the browser inside the page. Everything here answers from that catalog, and throws
 * `CoinCatalogUnavailable` while there is none: a page that knows no coin must fail, never show a wrong decimal.
 */

/** `GET /api/social/coins/listed`: every listed coin, in its fixed order. */
export const LISTED_COINS_PATH = "/api/social/coins/listed" satisfies RoutePath;

const coinType = z.string().regex(COIN_TYPE);
const iconUrl = z.string().max(512).regex(/^(https:\/\/|\/blast-ui\/)/);
const objectId = z.string().regex(/^0x[0-9a-f]{64}$/);
const orderNumber = z.number().int().min(0).max(10_000);

const usdCutoff = z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/);

/** What blast-infra's `whale` label means now: the settings its writer runs with. */
const labelCutoffsSchema = z.object({
  /** One trade of at least this many dollars, on a coin's curve. */
  whale_curve_trade_usd: usdCutoff,
  /** The same in a pool: a graduated or a listed coin. */
  whale_pool_trade_usd: usdCutoff,
}).readonly();
export type LabelCutoffs = z.infer<typeof labelCutoffsSchema>;

const listedPoolSchema = z.object({
  key: z.string().regex(MIGRATOR_POOL_KEY),
  quote_type: coinType,
  /** `chart`: the pool the price and the chart come from. `tape`: its trades are shown too. */
  role: z.enum(["chart", "tape"]),
}).readonly();

/** One row of `chain_read_v1.listed_coins`. A field this build does not know is ignored, so the list can grow first. */
export const listedCoinSchema = z.object({
  coin_type: coinType,
  position: orderNumber,
  /** `test`: play money. It can be raised in where a deployment allows it, and is never shown as a listed coin. */
  kind: z.enum(["ecosystem", "blast_v1", "test"]),
  /** Null for a test coin only. */
  category: z.string().min(1).max(64).nullable(),
  symbol: z.string().min(1).max(32),
  name: z.string().min(1).max(64),
  chain_name: z.string().min(1).max(64).nullable(),
  decimals: z.number().int().min(0).max(255),
  /** Sent to every client, so it is a full address wherever one exists. */
  icon_url: iconUrl.nullable(),
  /** The website's own copy of the picture. */
  site_icon_url: iconUrl.nullable(),
  /** The coin's older `CoinMetadata` object, where it has one. A bridge order must name this one. */
  metadata_id: objectId.nullable(),
  dev: objectId.nullable(),
  verified_team: z.boolean(),
  verified_community: z.boolean(),
  post_quantum: z.string().min(1).max(64).nullable(),
  /**
   * A coin a creator may raise in. Home sends this number for a coin's quote, so it is never reused; and a saved draft in
   * a coin without one cannot be opened, so a coin keeps it. The launch policy on chain is what stops new raises.
   */
  raise_order: z.number().int().min(0).max(255).nullable(),
  wallet_order: orderNumber.nullable(),
  usd_stable: z.boolean(),
  price_source: z.enum(["pyth", "pool"]).nullable(),
  holders_tracked: z.boolean(),
  tracking_started_at_ms: z.number().int().positive().safe().nullable(),
  pools: z.array(listedPoolSchema).max(16).readonly(),
  /** The same on every row. Only hints read it, so a value we cannot read is left out and never costs the list. */
  label_cutoffs: labelCutoffsSchema.nullish().catch(undefined),
}).readonly();
export type ListedCoinRow = z.infer<typeof listedCoinSchema>;

/** The answer of `LISTED_COINS_PATH`. `partial`: this list lacks coins that were wrong, so it takes no good list's place. */
export type ListedCoinsResponse = Readonly<{ coins: readonly ListedCoinRow[]; partial?: true }>;

/** The coin a pool page prices against. */
export type PoolQuote = Readonly<{ coinType: string; symbol: string; decimals: number }>;

/** A listed coin as the code reads it. An optional field is left out, never set to a false value. */
export type ListedCoin = Readonly<{
  coinType: string;
  kind: ListedCoinRow["kind"];
  category: string;
  symbol: string;
  name: string;
  /** The name on chain, when the shown one differs. */
  onChainName?: string;
  decimals: number;
  logoUrl: string;
  /** Its `CoinMetadata` object on chain. */
  metadataId?: string;
  /** The wallet that launched a Blast V1 coin. */
  dev?: string;
  verifiedTeam?: true;
  verifiedCommunity?: true;
  postQuantum?: string;
  raiseOrder?: number;
  usdStable: boolean;
  priceSource: ListedCoinRow["price_source"];
  /** blast-infra does not count this coin's holders. */
  holderCoverage?: "untracked";
  /** Prices and trades are complete from here on. */
  trackingStartedAtMs?: number;
  /** The pool behind the coin's own Home row. SUI has none: it is what the other coins are paid in. */
  poolKey?: string;
}>;

/** The indexer follows a listed coin on these venues alone. */
type ListedPoolKey = `${MigratorVenue}:0x${string}`;

/**
 * A coin whose page is a pool page: its charted pool, every pool it trades in and the coin it is priced in.
 * `major`: priced in another coin than SUI.
 */
export type ListedPoolCoin = ListedCoin & Readonly<{ poolKey: ListedPoolKey; poolKeys: readonly [ListedPoolKey, ...ListedPoolKey[]]; quote: PoolQuote; major: boolean }>;

export type CoinCatalog = Readonly<{
  /** The rows as they arrived, to hand on. */
  rows: readonly ListedCoinRow[];
  /** Every listed coin in its fixed order. Test coins are left out. */
  coins: readonly ListedCoin[];
  /** The coins with a Home row of their own: all with a tracked pool, except SUI. */
  tracked: readonly ListedPoolCoin[];
  /** The coins a creator may raise in, test coins included, by `raiseOrder`. */
  raise: readonly (ListedCoin & Readonly<{ raiseOrder: number }>)[];
  /** The coins a wallet always shows, first to last. */
  preferred: readonly ListedCoin[];
  byType: ReadonlyMap<string, ListedCoin>;
  poolCoins: ReadonlyMap<string, ListedPoolCoin>;
  poolKeys: ReadonlySet<string>;
}>;

export class CoinCatalogUnavailable extends Error {
  readonly code = "coin_catalog_unavailable";
  constructor() {
    super("The coin list has not been read yet.");
    this.name = "CoinCatalogUnavailable";
  }
}

/** The list as it was sent is not usable. Names the field only: the caller keeps its last good copy. */
export class CoinCatalogInvalid extends Error {
  readonly code = "coin_catalog_invalid";
  readonly reason: string;
  /** The coin that is wrong, where the list would do without it. */
  readonly row: ListedCoinRow | undefined;
  constructor(reason: string, row?: ListedCoinRow) {
    super(`The coin list was refused: ${reason}.`);
    this.name = "CoinCatalogInvalid";
    this.reason = reason;
    this.row = row;
  }
}

/**
 * Builds the catalog, or refuses the whole list. One wrong row is a reason to keep yesterday's list: a coin twice, or
 * two coins under one raise number, would make a page name the wrong pay coin.
 */
export function buildCoinCatalog(input: unknown): CoinCatalog {
  const parsed = z.array(listedCoinSchema).min(1).max(2_000).safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new CoinCatalogInvalid(`${issue?.path.join(".") || "list"} ${issue?.code ?? ""}`.trim());
  }
  return catalogOf(parsed.data);
}

/**
 * For a process with no good list at all, not even a copy: the rows of a refused list without the coins that are wrong,
 * and what was wrong with each. One wrong coin must not take every other coin off the site. The coin is unknown then, as
 * any coin that is not listed. Nothing works without SUI and USDC, so a list without them is still refused.
 */
export function withoutWrongCoins(input: unknown): Readonly<{ rows: readonly ListedCoinRow[]; wrong: readonly string[] }> {
  const wrong: string[] = [];
  let rows = (Array.isArray(input) ? input : []).flatMap((row: unknown, index) => {
    const parsed = listedCoinSchema.safeParse(row);
    if (!parsed.success) wrong.push(`${index}.${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.code}`);
    return parsed.success ? [parsed.data] : [];
  });
  for (;;) {
    try {
      return { rows: catalogOf(rows).rows, wrong };
    } catch (error) {
      if (!(error instanceof CoinCatalogInvalid) || !error.row) throw error;
      wrong.push(error.reason);
      rows = rows.filter((row) => row !== error.row);
    }
  }
}

const isPayCoin = (row: ListedCoinRow) => row.coin_type === SUI_COIN_TYPE || row.coin_type === USDC_COIN_TYPE;

function catalogOf(unsorted: readonly ListedCoinRow[]): CoinCatalog {
  // Not `toSorted`: Firefox has it from 115, the floor is 111, and every page needs this list.
  const rows = [...unsorted].sort((left, right) => left.position - right.position);
  onlyOnce(rows, "coin_type");
  onlyOnce(rows, "position");
  onlyOnce(rows, "raise_order");
  onlyOnce(rows, "wallet_order");
  // A bridge order names a coin by this id: SUI with the id of USDC would buy the wrong one.
  onlyOnce(rows, "metadata_id");
  const byRowType = new Map(rows.map((row) => [row.coin_type, row]));
  checkPayCoins(rows, byRowType);

  const listed = rows.filter((row) => row.kind !== "test");
  const nameless = listed.find((row) => row.category === null);
  if (nameless) throw new CoinCatalogInvalid(`${nameless.symbol} has no category`, nameless);
  const poolCoins = new Map<string, ListedPoolCoin>();
  for (const row of listed) {
    const coin = poolCoinOf(row, byRowType);
    if (coin) poolCoins.set(row.coin_type, coin);
  }
  // After each coin's own pools: a coin that is wrong by itself must not cost another one its place.
  const poolKeys = new Set<string>();
  for (const row of olderFirst(listed)) {
    for (const { key } of row.pools) {
      if (poolKeys.has(key)) throw new CoinCatalogInvalid(`${row.symbol} shares a pool`, row);
      poolKeys.add(key);
    }
  }
  const coins = listed.map(listedCoinOf);
  return Object.freeze({
    rows,
    coins,
    tracked: [...poolCoins.values()].filter((coin) => coin.coinType !== SUI_COIN_TYPE),
    raise: rows.filter((row) => row.raise_order !== null).map((row) => ({ ...listedCoinOf(row), raiseOrder: row.raise_order! })).sort((left, right) => left.raiseOrder - right.raiseOrder),
    preferred: listed.filter((row) => row.wallet_order !== null).sort((left, right) => left.wallet_order! - right.wallet_order!).map(listedCoinOf),
    byType: new Map(coins.map((coin) => [coin.coinType, coin])),
    poolCoins,
    poolKeys,
  });
}

function checkPayCoins(rows: readonly ListedCoinRow[], byType: ReadonlyMap<string, ListedCoinRow>): void {
  // Every page needs these two: gas is paid in SUI, and a draft without a pay coin raises USDC. Their tickers name the pay
  // buttons and their decimals are fixed on chain.
  for (const [symbol, type, decimals] of [["SUI", SUI_COIN_TYPE, 9], ["USDC", USDC_COIN_TYPE, 6]] as const) {
    const row = byType.get(type);
    if (row?.kind !== "ecosystem" || row.raise_order === null) throw new CoinCatalogInvalid(`${symbol} is missing`);
    if (row.symbol !== symbol) throw new CoinCatalogInvalid(`${symbol} has another ticker`);
    if (row.decimals !== decimals) throw new CoinCatalogInvalid(`${symbol} has other decimals than on chain`);
  }
  // Create shows a raise coin by its ticker, with a dollar sign for USDC.
  const twice = secondOf(rows.filter((row) => row.raise_order !== null), (row) => row.symbol.toUpperCase());
  if (twice) throw new CoinCatalogInvalid(`two raise coins are called ${twice.symbol.toUpperCase()}`, twice);
  // A raise is cut to cents and paid in 64-bit atoms, up to a billion coins.
  const unpayable = rows.find((row) => row.raise_order !== null && (row.decimals < 2 || row.decimals > 9));
  if (unpayable) throw new CoinCatalogInvalid(`${unpayable.symbol} cannot be raised in with ${unpayable.decimals} decimals`, unpayable);
}

function onlyOnce(rows: readonly ListedCoinRow[], field: "coin_type" | "position" | "raise_order" | "wallet_order" | "metadata_id"): void {
  const twice = secondOf(rows.filter((row) => row[field] !== null), (row) => row[field]);
  if (twice) throw new CoinCatalogInvalid(`${field} is there twice`, twice);
}

/** Where two coins claim one thing, the first of these keeps it: SUI and USDC, then the older raise coin. */
function olderFirst(rows: readonly ListedCoinRow[]): readonly ListedCoinRow[] {
  const age = (row: ListedCoinRow) => (isPayCoin(row) ? -1 : row.raise_order ?? Infinity);
  return [...rows].sort((left, right) => age(left) - age(right) || left.position - right.position);
}

/** The first coin that has what a coin before it already has. */
function secondOf(rows: readonly ListedCoinRow[], valueOf: (row: ListedCoinRow) => unknown): ListedCoinRow | undefined {
  const seen = new Set<unknown>();
  return olderFirst(rows).find((row) => {
    if (seen.has(valueOf(row))) return true;
    seen.add(valueOf(row));
    return false;
  });
}

const chartPool = (row: ListedCoinRow) => row.pools.find((pool) => pool.role === "chart");

function listedCoinOf(row: ListedCoinRow): ListedCoin {
  const chart = chartPool(row);
  return {
    coinType: row.coin_type,
    kind: row.kind,
    category: row.category ?? "",
    symbol: row.symbol,
    name: row.name,
    ...(row.chain_name !== null && { onChainName: row.chain_name }),
    decimals: row.decimals,
    logoUrl: row.icon_url ?? "",
    ...(row.metadata_id !== null && { metadataId: row.metadata_id }),
    ...(row.dev !== null && { dev: row.dev }),
    ...(row.verified_team && { verifiedTeam: true as const }),
    ...(row.verified_community && { verifiedCommunity: true as const }),
    ...(row.post_quantum !== null && { postQuantum: row.post_quantum }),
    ...(row.raise_order !== null && { raiseOrder: row.raise_order }),
    usdStable: row.usd_stable,
    priceSource: row.price_source,
    ...(!row.holders_tracked && { holderCoverage: "untracked" as const }),
    ...(row.tracking_started_at_ms !== null && { trackingStartedAtMs: row.tracking_started_at_ms }),
    ...(chart && row.coin_type !== SUI_COIN_TYPE && { poolKey: chart.key }),
  };
}

function poolCoinOf(row: ListedCoinRow, rows: ReadonlyMap<string, ListedCoinRow>): ListedPoolCoin | null {
  if (!row.pools.length) return null;
  const charts = row.pools.filter((pool) => pool.role === "chart");
  const chart = charts[0];
  // The chart, the trades and the FDV of one page are all in one coin.
  if (!chart || charts.length > 1 || row.pools.some((pool) => pool.quote_type !== chart.quote_type)) {
    throw new CoinCatalogInvalid(`${row.symbol} needs one chart pool, and one quote for all its pools`, row);
  }
  const quote = rows.get(chart.quote_type);
  if (!quote || quote.kind === "test" || quote.coin_type === row.coin_type) throw new CoinCatalogInvalid(`${row.symbol} has a pool in an unlisted coin`, row);
  const tapes = row.pools.filter((pool) => pool !== chart);
  return {
    ...listedCoinOf(row),
    poolKey: chart.key as ListedPoolKey,
    poolKeys: [chart.key as ListedPoolKey, ...tapes.map((pool) => pool.key as ListedPoolKey)],
    quote: { coinType: quote.coin_type, symbol: quote.symbol, decimals: quote.decimals },
    major: quote.coin_type !== SUI_COIN_TYPE,
  };
}

function canonical(type: string): string | null {
  try { return normalizeStructTag(type); } catch { return null; }
}

/**
 * Makes `rows` this process's catalog and returns it. An unusable list throws `CoinCatalogInvalid` and changes nothing.
 * The same list again keeps the same object, so what was computed from it stays computed.
 *
 * A coin's decimals and raise number never change while a process runs, also when the coin leaves the list and comes
 * back: a payment that was checked with one number must not be built with another. A correction of either reaches a
 * process when it starts. Rows `fromCopy` fix no number, as a copy may be older than a correction: the database's first
 * answer corrects it, and in a process without a database the next copy does. `partial`: the rows of `withoutWrongCoins`.
 */
export function installCoinCatalog(rows: unknown, { fromCopy = false, partial = false } = {}): CoinCatalog {
  const source = JSON.stringify(rows) ?? "";
  const { held } = coinCatalogSlot;
  const catalog = held?.source === source ? held.catalog : buildCoinCatalog(rows);
  const numbers = fromCopy ? held?.numbers : moneyNumbers(catalog.rows, held?.numbers);
  coinCatalogSlot.held = { source, catalog, numbers, partial };
  return catalog;
}

/** The rows as the website installs them: a coin wears the site's own copy of its picture, where there is one. */
export function withSitePictures(rows: readonly ListedCoinRow[]): readonly ListedCoinRow[] {
  return rows.map((row) => ({ ...row, icon_url: row.site_icon_url ?? row.icon_url }));
}

/** What the database has said about money so far: each coin's decimals and raise number, and whose number each one is. */
export type MoneyNumbers = Readonly<{ decimals: ReadonlyMap<string, number>; raise: ReadonlyMap<string, number>; raiseCoin: ReadonlyMap<number, string> }>;

function moneyNumbers(rows: readonly ListedCoinRow[], held?: MoneyNumbers): MoneyNumbers {
  const decimals = new Map(held?.decimals);
  const raise = new Map(held?.raise);
  const raiseCoin = new Map(held?.raiseCoin);
  for (const { coin_type: type, symbol, decimals: places, raise_order: number } of rows) {
    if ((decimals.get(type) ?? places) !== places) throw new CoinCatalogInvalid(`${symbol} has other decimals than before`);
    decimals.set(type, places);
    if (number === null) continue;
    if ((raise.get(type) ?? number) !== number) throw new CoinCatalogInvalid(`${symbol} has another raise number than before`);
    if ((raiseCoin.get(number) ?? type) !== type) throw new CoinCatalogInvalid(`${symbol} has the raise number of another coin`);
    raise.set(type, number);
    raiseCoin.set(number, type);
  }
  return { decimals, raise, raiseCoin };
}

/** This process's catalog, or null before the first good list. */
export function installedCoinCatalog(): CoinCatalog | null {
  if (coinCatalogSlot.held) return coinCatalogSlot.held.catalog;
  const rows = coinCatalogSlot.read?.() ?? null;
  return rows === null ? null : installCoinCatalog(rows);
}

/** The sizes behind the Whale label, or undefined where the list does not say them. */
export function labelCutoffs(): LabelCutoffs | undefined {
  return installedCoinCatalog()?.rows[0]?.label_cutoffs ?? undefined;
}

/** Whether wrong coins were left out of this process's list. Such a list is never kept as a copy. */
export const coinCatalogIsPartial = (): boolean => coinCatalogSlot.held?.partial ?? false;

/** Tests only: back to a process that has read no list. */
export function clearCoinCatalog(): void {
  delete coinCatalogSlot.held;
}

export function coinCatalog(): CoinCatalog {
  const catalog = installedCoinCatalog();
  if (!catalog) throw new CoinCatalogUnavailable();
  return catalog;
}

/**
 * A value computed from the catalog, once per catalog. Use it where a `const` would be computed as a file loads: at that
 * moment no list has been read, and a list that changes later would never reach it.
 */
export function fromCatalog<Value>(build: (catalog: CoinCatalog) => Value): () => Value {
  const built = new WeakMap<CoinCatalog, Readonly<{ value: Value }>>();
  return () => {
    const catalog = coinCatalog();
    let entry = built.get(catalog);
    if (!entry) {
      entry = { value: build(catalog) };
      built.set(catalog, entry);
    }
    return entry.value;
  };
}

/**
 * The listed coin of a type: case-sensitive module and struct. A matching name or ticker never makes a coin listed.
 *
 * Every coin mark on screen asks this, so a Home list asks it once per row per render. The written form is the
 * normalized one almost always, and matching it costs one map read; normalizing is the slow path, kept for a type that
 * arrives with padded addresses or spacing.
 */
export function coreCoin(coinType: string): ListedCoin | undefined {
  return byWrittenType(coinCatalog().byType, coinType);
}

/** A coin whose page is a pool page, or undefined. */
export function indexedPoolCoin(coinType: string): ListedPoolCoin | undefined {
  return byWrittenType(coinCatalog().poolCoins, coinType);
}

/** Whether blast-infra counts this listed coin's holders. It answers none until it has read them all once. */
export function countsHolders(coinType: string): boolean {
  const coin = coreCoin(coinType);
  return coin?.poolKey !== undefined && coin.holderCoverage === undefined;
}

function byWrittenType<Coin>(coins: ReadonlyMap<string, Coin>, type: string): Coin | undefined {
  const exact = coins.get(type);
  if (exact) return exact;
  const long = canonical(type);
  return long === null ? undefined : coins.get(long);
}

/** The two coins a pool is priced in. Every list has both. */
export const suiPoolQuote = fromCatalog(({ byType }) => poolQuoteOf(byType, SUI_COIN_TYPE));
export const usdcPoolQuote = fromCatalog(({ byType }) => poolQuoteOf(byType, USDC_COIN_TYPE));

function poolQuoteOf(coins: ReadonlyMap<string, ListedCoin>, coinType: string): PoolQuote {
  const { symbol, decimals } = coins.get(coinType)!;
  return { coinType, symbol, decimals };
}

/** Every listed coin, in its fixed order. */
export const listedCoins = () => coinCatalog().coins;
/** The coins with a tracked pool: each has its own Home row. */
export const trackedPoolCoins = () => coinCatalog().tracked;
/** The other listed coins, shown as ecosystem coins. */
export const ecosystemListCoins = fromCatalog(({ coins }) => coins.filter((coin) => coin.poolKey === undefined));
/** Preferred coins break equal-value ties in coin lists. */
export const preferredCoins = () => coinCatalog().preferred;

export function coinPriority(coinType: string): number {
  const coin = coreCoin(coinType);
  const preferred = preferredCoins();
  if (!coin) return preferred.length + 1;
  const index = preferred.findIndex((row) => row.coinType === coin.coinType);
  return index < 0 ? preferred.length : index;
}

/** Pools with no Blast launch behind them: their chart names no V2 migration. */
export const isStandalonePool = (poolKey: string): boolean => coinCatalog().poolKeys.has(poolKey);

/** What a screen shows beside a coin's name. An optional mark is left out, never set to a false value. */
export type CoinMarks = Readonly<{ verified: boolean; verifiedCommunity?: true; postQuantum?: string }>;

/**
 * The one answer to "does this coin wear a check": our coin list's mark, or `verifiedTeam`, the server's word on a
 * coin launched on Blast. Marks belong to the exact coin type, so a coin launched as "SUI" gets none of SUI's.
 */
export function coinMarks(coinType: string, verifiedTeam = false): CoinMarks {
  const coin = coreCoin(coinType);
  return {
    verified: verifiedTeam || coin?.verifiedTeam === true,
    ...(coin?.verifiedCommunity && { verifiedCommunity: true as const }),
    ...(coin?.postQuantum !== undefined && { postQuantum: coin.postQuantum }),
  };
}

/** Only a listed coin with a different on-chain spelling overrides supplied metadata. */
export function coinDisplayAlias(coinType: string): (ListedCoin & Readonly<{ onChainName: string }>) | undefined {
  const coin = coreCoin(coinType);
  return coin?.onChainName === undefined ? undefined : { ...coin, onChainName: coin.onChainName };
}

/** Keep the on-chain spelling searchable alongside the display name. */
export function coinNameMatches(coinType: string, name: string, lowerQuery: string): boolean {
  return name.toLowerCase().includes(lowerQuery) || !!coinDisplayAlias(coinType)?.onChainName.toLowerCase().includes(lowerQuery);
}

/** What each character reads as at a glance. A `$` reads both ways (`tickerReadings`). */
const READS_AS: Readonly<Record<string, string>> = { l: "i", 1: "i", "|": "i", 0: "o", 5: "s", 3: "e", 4: "a", "@": "a", 8: "b", 7: "t" };

/** `usdc`, `USDC.` and `U5DC` read as one ticker; a ticker with no letter or digit stays itself. */
const tickerKey = (symbol: string) =>
  symbol.normalize("NFKD").toLowerCase().replaceAll("vv", "w").replace(/[l1|053478@]/g, (character) => READS_AS[character]!).replace(/[^\p{L}\p{N}]/gu, "") || symbol;
const byTicker = fromCatalog(({ coins }) => new Map(coins.map((coin) => [tickerKey(coin.symbol), coin])));

/**
 * `$` is a sign before a ticker (`$USDC`) or an S inside one (`$UI`, `U$DC`), and both in `$U$DC`, `$$UI` and `U$$DC`,
 * also behind a dot or an emoji. No ticker starts with more than two S.
 */
const tickerReadings = (symbol: string) => {
  const plain = symbol.normalize("NFKD").replace(/[^\p{L}\p{N}$]/gu, "");
  const rest = plain.replace(/^\$+/, "").replaceAll("$", "s");
  const signs = plain.length - rest.length;
  const firstIsSign = plain.replace("$", "").replaceAll("$", "s");
  return [symbol, firstIsSign, ...["", "s", "ss"].slice(0, signs + 1).map((start) => start + rest)];
};

/** The listed coin whose ticker an unlisted one wears: anybody can send a wallet a fake of it. */
export const listedTwin = (coinType: string, symbol: string): ListedCoin | undefined =>
  coreCoin(coinType) ? undefined : tickerReadings(symbol).map((reading) => byTicker().get(tickerKey(reading))).find(Boolean);

/** An emoji, but not a boxed letter or a flag's (🆂, 🇸) or a sign made of letters (™): those read as a ticker. */
const EMOJI = String.raw`(?![\u00a9\u00ae\u2122\u2139\u24c2\u{1f100}-\u{1f1ff}])\p{Extended_Pictographic}[\ufe0f\p{Emoji_Modifier}]?`;
const PLAIN_TICKER = new RegExp(String.raw`^(?:[A-Za-z0-9$.\- ]|${EMOJI}(?:\u200d${EMOJI})*)*$`, "u");

/**
 * A character outside A to Z and 0 to 9, which no launch on Blast can have: a Cyrillic С, a boxed letter or a hidden one
 * that turns the text around. No list of look-alikes is ever complete, so everything but an emoji and `$`, `.`, `-` counts.
 */
export const hasOddCharacter = (symbol: string): boolean => !PLAIN_TICKER.test(symbol);

export function blastV1Coin(coinType: string): ListedCoin | undefined {
  const coin = coreCoin(coinType);
  return coin?.kind === "blast_v1" ? coin : undefined;
}

/**
 * A listed coin that is a meme coin: a Blast V1 coin or another community's (POP, QCAT, LOFI), never SUI, a stablecoin, a
 * wrapped coin or a project's token. A coin that is not on our list is none, whatever its ticker.
 */
export function listedMeme(coinType: string): ListedCoin | undefined {
  const coin = coreCoin(coinType);
  return coin && (coin.category === "Community" || coin.category === "Legacy" || coin.verifiedCommunity === true) ? coin : undefined;
}

/**
 * A coin's shown symbol and name. A listed ticker that replaces the indexed one (hBTC → hashiBTC) brings its listed name
 * too, so hashiBTC never pairs with the indexed name "BTC". Blast V1 coins always use the listed name.
 */
export function curatedIdentity(coinType: string, symbol: string, name: string): { symbol: string; name: string } {
  const coin = coreCoin(coinType);
  return coin && (coin.symbol !== symbol || coin.kind === "blast_v1") ? { symbol: coin.symbol, name: coin.name } : { symbol, name };
}
