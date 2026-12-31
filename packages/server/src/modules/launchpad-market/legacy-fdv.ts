import { PRICE_TIP_READY } from "@blast/core/modules/social/prices/keyed.ts";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { SuiGraphQLClient } from "@mysten/sui/graphql";
import { normalizeStructTag, parseStructTag } from "@mysten/sui/utils";
import { z } from "zod";
import { exactAtoms, exactDecimal, exactText, fixedExact, multiplyExact, shiftExact } from "@blast/core/lib/exact-amount.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { replicaPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { LegacyCoinMarket, LegacyDiscoveryMarket } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { fromCatalog, suiPoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { optionalSource } from "@blast/server/modules/social/optional-source.ts";
import { usdOfSides } from "@blast/server/modules/social/home/fdv.ts";
import { createPublicPresaleReader } from "@blast/server/modules/social/presales/public-reads.ts";
import { socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";

import { exactPool, marketPools, type MarketPool } from "@blast/server/config/exact-pool.ts";

type UsdObservation = Readonly<{
  priceUsd: string;
  asOfMs: number;
}>;

export type TrackedPoolMarket = Readonly<{
  price?: UsdObservation;
  totalSupplyAtoms?: string;
  circulatingSupplyAtoms?: string;
  liquidity?: TrackedPoolLiquidity;
}>;

/** What the pool really holds of both coins, in dollars. */
export type TrackedPoolLiquidity = Readonly<{ poolKey: string; usd: string; asOfMs: number }>;

type TrackedPoolMarkets = Readonly<Record<string, TrackedPoolMarket | undefined>>;

/** A coin's minted total and what sits at 0x0, read together. */
export type SupplyObservation = Readonly<{ total: string; burned: string; asOfMs: number }>;
type SupplyObservations = Readonly<Record<string, SupplyObservation | undefined>>;

type PoolMarketSnapshot = Readonly<{
  legacy?: LegacyDiscoveryMarket;
  tracked?: TrackedPoolMarkets;
  supplies?: SupplyObservations;
}>;

const POOL_TYPES = {
  cetus: "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::Pool",
  bluefin: "0x3492c874c1e3b3e2984e8c41b589e642d4d0a5d6459e5a9cfc2d52fd7c89c267::pool::Pool",
};

function poolDescriptor(coin: MarketPool) {
  const [venue, objectId] = coin.poolKey.split(":");
  const poolType = POOL_TYPES[venue as keyof typeof POOL_TYPES];
  return { coin, objectId, type: `${poolType}<${coin.coinType},${coin.quote.coinType}>` };
}

/** A coin that is not on the list yet: its metadata and its pool are checked on chain before it has a price. */
const isRegistered = (coin: MarketPool): boolean => "preview" in coin || coin.coinType === exactPool()?.coinType;

const pools = fromCatalog(() => marketPools().map(poolDescriptor));
// SUI also for the pool this server registers itself, which is not among these.
const poolQuoteTypes = fromCatalog(() => [...new Set([suiPoolQuote().coinType, ...pools().map(({ coin }) => coin.quote.coinType)])]);
const BURN_ADDRESS = `0x${"0".repeat(64)}`;
const CACHE_MS = 10_000;
const SUPPLY_KEEP_MS = 600_000;
// A service running an older catalog or shape must not overwrite this batch with fewer markets or figures.
const cacheKey = fromCatalog(() => JSON.stringify(["legacy-market-v4", pools().map(({ coin }) => [coin.coinType, coin.poolKey, coin.decimals])]));

/** Pool price is quote atoms per coin atom, stored as a Q64.64 square root.
 * Dividing its square by 2^128 is exactly multiplying by 5^128 / 10^128.
 */
function legacyPoolPrice(sqrtPrice: unknown) {
  if (typeof sqrtPrice !== "string" || !/^[1-9]\d{0,38}$/.test(sqrtPrice)) return null;
  const sqrt = BigInt(sqrtPrice);
  if (sqrt >= 1n << 128n) return null;
  return { n: sqrt * sqrt * 5n ** 128n, scale: 128 };
}

export function legacyFdvUsd(sqrtPrice: unknown, supply: bigint, quoteUsd: string): string | null {
  const value = valuationUsd(legacyPoolPrice(sqrtPrice), supply, quoteUsd, suiPoolQuote().decimals);
  return value && fixedExact(value, 2);
}

/** Convert quote atoms per coin atom to dollars per whole coin. */
export function trackedPoolPriceUsd(
  quoteAtomPrice: string | undefined,
  quoteUsd: string | null,
  coinDecimals: number,
  quoteDecimals = suiPoolQuote().decimals,
): string | undefined {
  const price = exactDecimal(quoteAtomPrice);
  const rate = exactDecimal(quoteUsd);
  if (!price?.n || !rate?.n) return undefined;
  return exactText(shiftExact(multiplyExact(price, rate), quoteDecimals - coinDecimals));
}

export function trackedPoolMarketOf(
  market: LegacyCoinMarket,
  coinDecimals: number,
  quoteUsd: UsdObservation | null,
  poolObservedAtMs: number | undefined,
  quoteDecimals = suiPoolQuote().decimals,
): TrackedPoolMarket | undefined {
  const { totalSupplyAtoms, circulatingSupplyAtoms } = market;
  const priceUsd = trackedPoolPriceUsd(market.price, quoteUsd?.priceUsd ?? null, coinDecimals, quoteDecimals);
  const price = priceUsd && quoteUsd && poolObservedAtMs !== undefined
    ? { priceUsd, asOfMs: Math.min(quoteUsd.asOfMs, poolObservedAtMs) }
    : undefined;
  if (!price && totalSupplyAtoms === undefined) return undefined;
  return { price, totalSupplyAtoms, circulatingSupplyAtoms };
}

/**
 * A tracked pool's two balances in dollars. `poolDescriptor` checks the pool's type, so `coin_a` is the
 * coin and `coin_b` its quote. A missing balance or price gives nothing, never a half.
 */
export function trackedPoolLiquidity(
  fields: Readonly<Record<string, unknown>> | null,
  coin: Pick<MarketPool, "poolKey" | "decimals" | "quote">,
  priceUsd: string | undefined,
  quoteUsd: string | undefined,
  asOfMs: number | undefined,
): TrackedPoolLiquidity | undefined {
  const { coin_a: coinAtoms, coin_b: quoteAtoms } = fields ?? {};
  if (typeof coinAtoms !== "string" || typeof quoteAtoms !== "string" || asOfMs === undefined) return undefined;
  const usd = usdOfSides([[coinAtoms, priceUsd ?? null, coin.decimals], [quoteAtoms, quoteUsd ?? null, coin.quote.decimals]]);
  return usd === null ? undefined : { poolKey: coin.poolKey, usd, asOfMs };
}

/** Graduated coins have no pending curve burns. Treasury supply already excludes native burns. */
function legacyCirculatingSupply(total: bigint | undefined, zeroBalance: string | undefined) {
  const burned = exactAtoms(zeroBalance, 0)?.n;
  return total !== undefined && burned !== undefined && burned <= total ? total - burned : undefined;
}

function valuationUsd(price: ReturnType<typeof legacyPoolPrice>, supply: bigint, quoteUsd: string, quoteDecimals: number) {
  const quote = exactAtoms(supply, quoteDecimals);
  const rate = exactDecimal(quoteUsd);
  if (!price || !quote || !rate?.n) return null;
  return multiplyExact(multiplyExact(price, quote), rate);
}

async function readQuoteUsd(): Promise<ReadonlyMap<string, UsdObservation>> {
  const database = autocommitReader(replicaPool(), "social", { label: "launchpad.legacy_fdv" });
  const now = Date.now();
  const { rows } = await database.read<{ coin_type: string; usd: string; as_of_ms: string }>(
    `SELECT coin_type, usd_price::text AS usd, as_of_ms::text FROM chain_read_v1.prices
     WHERE coin_type = ANY($1::text[]) AND usd_price > 0 AND ${PRICE_TIP_READY}
       AND as_of_ms BETWEEN $2 AND $3`,
    [poolQuoteTypes(), now - PORTFOLIO_PRICE_MAX_AGE_MS + CACHE_MS, now],
  );
  const quotes = new Map<string, UsdObservation>();
  for (const row of rows) {
    const asOfMs = Number(row.as_of_ms);
    if (Number.isSafeInteger(asOfMs) && asOfMs > 0) {
      quotes.set(row.coin_type, { priceUsd: row.usd, asOfMs });
    }
  }
  return quotes;
}

async function readCoinInfo(coin: MarketPool, signal: AbortSignal) {
  const node = socialMainnetClient("legacy-fdv");
  const { response } = await node.stateService.getCoinInfo({ coinType: coin.coinType }, { abort: signal });
  if (!response.coinType || normalizeStructTag(response.coinType) !== coin.coinType) return null;
  if (isRegistered(coin) && response.metadata?.decimals !== coin.decimals) return null;
  const description = response.metadata?.description?.trim();
  return {
    supply: response.treasury?.totalSupply,
    description: description && description.length <= 1024 ? description : undefined,
  };
}

async function readBurnBalance({ coinType }: MarketPool, signal: AbortSignal) {
  const node = socialMainnetClient("legacy-fdv");
  const { response: { balance } } = await node.stateService.getBalance({ owner: BURN_ADDRESS, coinType }, { abort: signal });
  if (!balance?.coinType || normalizeStructTag(balance.coinType) !== coinType) return undefined;
  return balance.balance?.toString();
}

/**
 * What this round read of a coin's supply, else the last whole answer for up to ten minutes. A supply hardly
 * moves, but without one the market cap and every holder's share are gone. The total and the burned amount
 * stay from one read, so a mint and its burn never show as a change.
 */
export function supplyOf(
  total: bigint | undefined, burned: string | undefined, readAtMs: number, last: SupplyObservation | undefined,
): SupplyObservation | undefined {
  if (total !== undefined && burned !== undefined && legacyCirculatingSupply(total, burned) !== undefined) {
    return { total: total.toString(), burned, asOfMs: readAtMs };
  }
  return last && readAtMs - last.asOfMs < SUPPLY_KEEP_MS ? last : undefined;
}

/** Each coin's newest supply: another process's answer can be older than ours, or miss a coin. */
export function newestSupplies(held: SupplyObservations, read: SupplyObservations): SupplyObservations {
  const newer = Object.entries(read).filter(([coinType, supply]) => supply && supply.asOfMs >= (held[coinType]?.asOfMs ?? 0));
  return { ...held, ...Object.fromEntries(newer) };
}

export function legacyCoinMarket(
  fields: Readonly<Record<string, unknown>> | null | undefined,
  info: Awaited<ReturnType<typeof readCoinInfo>> | undefined,
  zeroBalance: string | undefined,
  quoteUsd: string | null,
  quoteDecimals = suiPoolQuote().decimals,
) {
  // Cetus and Bluefin leave the last swap's closing price in the pool.
  const price = legacyPoolPrice(fields?.current_sqrt_price);
  const fee = fields?.fee_rate;
  const feeRate = typeof fee === "string" && /^[0-9]{1,6}$/.test(fee) ? Number(fee) : undefined;
  const circulating = legacyCirculatingSupply(info?.supply, zeroBalance);
  const cap = circulating !== undefined && quoteUsd ? valuationUsd(price, circulating, quoteUsd, quoteDecimals) : null;
  const fdv = info?.supply !== undefined && quoteUsd ? valuationUsd(price, info.supply, quoteUsd, quoteDecimals) : null;
  const market: LegacyCoinMarket = {
    price: price ? exactText(price) : undefined,
    totalSupplyAtoms: info?.supply?.toString(),
    circulatingSupplyAtoms: circulating?.toString(),
    marketCapUsd: cap ? exactText(cap) : undefined,
    feeRate,
    description: info?.description,
  };
  return { market, fdv: fdv && fixedExact(fdv, 2) };
}

function withKeptSupply(
  info: Awaited<ReturnType<typeof readCoinInfo>>, burned: string | undefined, readAtMs: number, last: SupplyObservation | undefined,
) {
  const supply = supplyOf(info?.supply, burned, readAtMs, last);
  if (!supply) return { info, burned };
  return { supply, info: { description: info?.description, supply: BigInt(supply.total) }, burned: supply.burned };
}

/** An FDV is as old as the older of its price and its supply. */
function earlierMs(priceMs: number | undefined, supplyMs: number | undefined) {
  return priceMs === undefined ? undefined : Math.min(priceMs, supplyMs ?? priceMs);
}

type PoolObject = Readonly<{ objectId: string; type: string; json: Readonly<Record<string, unknown>> | null }>;

function poolFields(pool: PoolObject | Error | undefined, { objectId, type }: ReturnType<typeof poolDescriptor>) {
  return pool && !(pool instanceof Error) && pool.objectId === objectId && pool.type === type ? pool.json : null;
}

/** Only a live primary pool can price a prerelease pair. The extra tape has no pricing authority. */
export function activeCetusPool(fields: Readonly<Record<string, unknown>> | null | undefined) {
  return fields?.is_pause === false && typeof fields.liquidity === "string" && /^[1-9]\d{0,38}$/.test(fields.liquidity);
}

async function loadLegacyMarket(batch: ReturnType<typeof pools>, last: SupplyObservations): Promise<PoolMarketSnapshot> {
  const readAtMs = Date.now();
  const signal = AbortSignal.timeout(2_000);
  const node = socialMainnetClient("legacy-fdv");
  const [quotes, poolsRead, infos, zeroBalances] = await Promise.all([
    optionalSource("legacy_quote_usd", readQuoteUsd, null),
    optionalSource("legacy_pools", async () => {
      const { objects } = await node.core.getObjects({ objectIds: batch.map(({ objectId }) => objectId), include: { json: true }, signal });
      return { objects, asOfMs: Date.now() };
    }, null),
    Promise.all(batch.map(({ coin }) => optionalSource("legacy_coin_info", () => readCoinInfo(coin, signal), null))),
    Promise.all(batch.map(({ coin }) => optionalSource("legacy_burn_balance", () => readBurnBalance(coin, signal), undefined))),
  ]);
  const legacyFdvUsd: Record<string, string> = {};
  const legacyMarket: Record<string, LegacyCoinMarket> = {};
  const tracked: Record<string, TrackedPoolMarket> = {};
  const supplies: Record<string, SupplyObservation> = {};
  for (const [index, descriptor] of batch.entries()) {
    const { coin } = descriptor;
    const fields = poolFields(poolsRead?.objects[index], descriptor);
    if (isRegistered(coin) && (!infos[index] || !activeCetusPool(fields))) continue;
    const quoteUsd = quotes?.get(coin.quote.coinType) ?? null;
    const { supply, info, burned } = withKeptSupply(infos[index], zeroBalances[index], readAtMs, last[coin.coinType]);
    if (supply) supplies[coin.coinType] = supply;
    const { market, fdv } = legacyCoinMarket(fields, info, burned, quoteUsd?.priceUsd ?? null, coin.quote.decimals);
    const snapshot = trackedPoolMarketOf(market, coin.decimals, quoteUsd, poolsRead?.asOfMs, coin.quote.decimals);
    const fdvAsOfMs = fdv === null ? undefined : earlierMs(snapshot?.price?.asOfMs, supply?.asOfMs);
    if (Object.values(market).some((value) => value !== undefined)) {
      legacyMarket[coin.coinType] = { ...market, fdvAsOfMs };
    }
    if (fdv !== null) legacyFdvUsd[coin.coinType] = fdv;
    if (snapshot) {
      const liquidity = trackedPoolLiquidity(fields, coin, snapshot.price?.priceUsd, quoteUsd?.priceUsd, poolsRead?.asOfMs);
      tracked[coin.coinType] = { ...snapshot, ...(liquidity && { liquidity }) };
    }
  }
  return { legacy: { legacyFdvUsd, legacyMarket }, tracked, supplies };
}

/**
 * One fixed pool batch shared by Discover and launchpad market readers. Every process remembers the supplies of
 * each answer it gets, its own or another's, so whichever loads next can fill in a supply Sui did not give.
 */
function readPoolMarket(key = cacheKey(), batch = pools()): Promise<PoolMarketSnapshot> {
  const local = processSingleton("launchpad.legacy-market", () => createPublicPresaleReader());
  const lastSupplies = processSingleton("launchpad.legacy-supplies", () => new Map<string, SupplyObservations>());
  return local(key, async () => {
    const answer = await optionalSource<PoolMarketSnapshot>("legacy_market", () =>
      publicReadCache("market")(key, () => loadLegacyMarket(batch, lastSupplies.get(key) ?? {}), CACHE_MS), {});
    if (answer.supplies) lastSupplies.set(key, newestSupplies(lastSupplies.get(key) ?? {}, answer.supplies));
    return answer;
  }, CACHE_MS);
}

export async function readLegacyMarket(): Promise<LegacyDiscoveryMarket> {
  return (await readPoolMarket()).legacy ?? {};
}

export async function readTrackedPoolMarket(coinType?: string): Promise<TrackedPoolMarkets> {
  const exact = exactPool();
  if (exact && coinType === exact.coinType) {
    const key = ["exact-pool-v2", coinType, exact.poolKey, exact.decimals].join(":");
    return (await readPoolMarket(key, [poolDescriptor(exact)])).tracked ?? {};
  }
  return (await readPoolMarket()).tracked ?? {};
}

/** Mysten's public mainnet GraphQL keeps every transaction; a full node prunes old publishes. */
const ARCHIVE_GRAPHQL_URL = "https://graphql.mainnet.sui.io/graphql";
const ARCHIVE_READ_TIMEOUT_MS = 2_500;
const PUBLISH_RETRY_MS = 600_000;

/** What there is of a coin and what of it sits at 0x0, both as of the newest checkpoint. */
const CIRCULATING_QUERY = `query ($coinType: String!, $burn: SuiAddress!) {
  checkpoint { timestamp query {
    coinMetadata(coinType: $coinType) { decimals supply }
    address(address: $burn) { balance(coinType: $coinType) { totalBalance } }
  } }
}`;
const atomsSchema = z.string().regex(/^\d{1,20}$/);
const circulatingSchema = z.object({ checkpoint: z.object({
  timestamp: z.iso.datetime(),
  query: z.object({
    coinMetadata: z.object({ decimals: z.number(), supply: atomsSchema }),
    address: z.object({ balance: z.object({ totalBalance: atomsSchema }) }),
  }),
}) });
/** How old the checkpoint may be: as old as the replica's for a launched coin (`PRICE_TIP_READY`). */
const CIRCULATING_MAX_AGE_MS = 30_000;

/**
 * The atoms of a tracked pool's coin in circulation now, never a kept answer. Both numbers are of one checkpoint, so a mint or
 * a burn between two reads is not half in it. Null when Sui does not say both, or not as of the last half minute.
 */
export async function readCirculatingNow(
  coinType: string, client: Pick<SuiGraphQLClient, "query"> = new SuiGraphQLClient({ network: "mainnet", url: ARCHIVE_GRAPHQL_URL }), now = Date.now,
): Promise<string | null> {
  const coin = [...marketPools(), exactPool()].find((pool) => pool?.coinType === coinType);
  if (!coin) return null;
  const { data, errors } = await client.query({ query: CIRCULATING_QUERY, variables: { coinType, burn: BURN_ADDRESS }, signal: AbortSignal.timeout(ARCHIVE_READ_TIMEOUT_MS) });
  const read = errors?.length ? null : circulatingSchema.safeParse(data).data?.checkpoint;
  if (!read || now() - Date.parse(read.timestamp) > CIRCULATING_MAX_AGE_MS || read.query.coinMetadata.decimals !== coin.decimals) return null;
  return legacyCirculatingSupply(BigInt(read.query.coinMetadata.supply), read.query.address.balance.totalBalance)?.toString() ?? null;
}

/**
 * When a coin type's package was published: the checkpoint time of the
 * package object's previous transaction. A published package never changes
 * (an upgrade is a new object), so that transaction is its publish.
 */
export async function packagePublishedMs(client: ClientWithCoreApi, coinType: string, signal?: AbortSignal): Promise<number | null> {
  const { object } = await client.core.getObject({ objectId: parseStructTag(coinType).address, include: { previousTransaction: true }, signal });
  if (object.type !== "package" || !object.previousTransaction) return null;
  const { Transaction } = await client.core.getTransaction({ digest: object.previousTransaction, signal });
  return Transaction?.timestampMs ?? null;
}

/**
 * A publish time never changes, so it is kept for good once read: one read
 * per coin per process, shared by concurrent requests, never one per request.
 * A failed or empty read is retried after ten minutes.
 */
export function publishTimes(read: (coinType: string) => Promise<number | null>, now: () => number = Date.now) {
  const known = new Map<string, number>();
  const retryAt = new Map<string, number>();
  const pending = new Map<string, Promise<void>>();
  const load = (coinType: string) => {
    const miss = () => { retryAt.set(coinType, now() + PUBLISH_RETRY_MS); };
    const done = Promise.resolve().then(() => read(coinType))
      .then((ms) => (ms === null ? miss() : known.set(coinType, ms)), miss)
      .then(() => { pending.delete(coinType); });
    pending.set(coinType, done);
    return done;
  };
  return async (coinTypes: readonly string[]): Promise<ReadonlyMap<string, number>> => {
    await Promise.all(coinTypes.map((coinType) => {
      if (known.has(coinType)) return undefined;
      return pending.get(coinType) ?? ((retryAt.get(coinType) ?? 0) > now() ? undefined : load(coinType));
    }));
    return new Map(coinTypes.flatMap((coinType) => {
      const ms = known.get(coinType);
      return ms === undefined ? [] : [[coinType, ms] as const];
    }));
  };
}

/** Each tracked pool coin's creation time: when its package was published. */
export function readTrackedPoolLaunches(coinTypes: readonly string[]): Promise<ReadonlyMap<string, number>> {
  return processSingleton("launchpad.tracked-pool-launches", () => {
    const client = new SuiGraphQLClient({ network: "mainnet", url: ARCHIVE_GRAPHQL_URL });
    return publishTimes((coinType) => packagePublishedMs(client, coinType, AbortSignal.timeout(ARCHIVE_READ_TIMEOUT_MS)));
  })(coinTypes);
}
