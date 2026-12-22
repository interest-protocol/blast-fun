import { PRICE_TIP_READY } from "@blast/core/modules/social/prices/keyed.ts";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { SuiGraphQLClient } from "@mysten/sui/graphql";
import { normalizeStructTag, parseStructTag } from "@mysten/sui/utils";
import { exactAtoms, exactDecimal, exactText, fixedExact, multiplyExact, shiftExact } from "@blast/core/lib/exact-amount.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { replicaPool } from "@blast/core/modules/database/pool.ts";
import { autocommitReader } from "@blast/core/modules/database/transaction.ts";
import { PORTFOLIO_PRICE_MAX_AGE_MS } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { LegacyCoinMarket, LegacyDiscoveryMarket } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { publicReadCache } from "@blast/server/modules/public-reads/shared-runtime.ts";
import { optionalSource } from "@blast/server/modules/social/optional-source.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";
import { createPublicPresaleReader } from "@blast/server/modules/social/presales/public-reads.ts";
import { socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";

import { exactPool, marketPools } from "@blast/server/config/exact-pool.ts";

type IndexedPoolCoin = (typeof marketPools)[number] | NonNullable<typeof exactPool>;

type UsdObservation = Readonly<{
  priceUsd: string;
  asOfMs: number;
}>;

export type TrackedPoolMarket = Readonly<{
  price?: UsdObservation;
  totalSupplyAtoms?: string;
  circulatingSupplyAtoms?: string;
}>;

type TrackedPoolMarkets = Readonly<Record<string, TrackedPoolMarket | undefined>>;

type PoolMarketSnapshot = Readonly<{
  legacy?: LegacyDiscoveryMarket;
  tracked?: TrackedPoolMarkets;
}>;

const POOL_TYPES = {
  cetus: "0x1eabed72c53feb3805120a081dc15963c204dc8d091542592abaf7a35689b2fb::pool::Pool",
  bluefin: "0x3492c874c1e3b3e2984e8c41b589e642d4d0a5d6459e5a9cfc2d52fd7c89c267::pool::Pool",
};

function poolDescriptor(coin: IndexedPoolCoin) {
  const [venue, objectId] = coin.poolKey.split(":");
  const poolType = POOL_TYPES[venue as keyof typeof POOL_TYPES];
  return { coin, objectId, type: `${poolType}<${coin.coinType},${coin.quote.coinType}>` };
}

const pools = marketPools.map(poolDescriptor);
const POOL_QUOTE_TYPES = [...new Set(pools.map(({ coin }) => coin.quote.coinType))];
const BURN_ADDRESS = `0x${"0".repeat(64)}`;
const CACHE_MS = 10_000;
const COIN_READ_TIMEOUT_MS = 2_000;
const SUPPLY_KEEP_MS = 600_000;
// A service running an older catalog must not overwrite this batch with fewer markets.
const CACHE_KEY = JSON.stringify(["legacy-market-v3", pools.map(({ coin }) => [coin.coinType, coin.poolKey, coin.decimals])]);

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
  const value = valuationUsd(legacyPoolPrice(sqrtPrice), supply, quoteUsd, SUI_POOL_QUOTE.decimals);
  return value && fixedExact(value, 2);
}

/** Convert quote atoms per coin atom to dollars per whole coin. */
export function trackedPoolPriceUsd(
  quoteAtomPrice: string | undefined,
  quoteUsd: string | null,
  coinDecimals: number,
  quoteDecimals = SUI_POOL_QUOTE.decimals,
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
  quoteDecimals = SUI_POOL_QUOTE.decimals,
): TrackedPoolMarket | undefined {
  const { totalSupplyAtoms, circulatingSupplyAtoms } = market;
  const priceUsd = trackedPoolPriceUsd(market.price, quoteUsd?.priceUsd ?? null, coinDecimals, quoteDecimals);
  const price = priceUsd && quoteUsd && poolObservedAtMs !== undefined
    ? { priceUsd, asOfMs: Math.min(quoteUsd.asOfMs, poolObservedAtMs) }
    : undefined;
  if (!price && totalSupplyAtoms === undefined) return undefined;
  return { price, totalSupplyAtoms, circulatingSupplyAtoms };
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
    [POOL_QUOTE_TYPES, now - PORTFOLIO_PRICE_MAX_AGE_MS + CACHE_MS, now],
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

async function readCoinInfo(coin: IndexedPoolCoin) {
  const node = socialMainnetClient("legacy-fdv");
  const { response } = await node.stateService.getCoinInfo({ coinType: coin.coinType }, { abort: AbortSignal.timeout(COIN_READ_TIMEOUT_MS) });
  if (!response.coinType || normalizeStructTag(response.coinType) !== coin.coinType) return null;
  if ((coin === exactPool || "preview" in coin) && response.metadata?.decimals !== coin.decimals) return null;
  const description = response.metadata?.description?.trim();
  return {
    supply: response.treasury?.totalSupply,
    description: description && description.length <= 1024 ? description : undefined,
  };
}

async function readBurnBalance({ coinType }: IndexedPoolCoin) {
  const node = socialMainnetClient("legacy-fdv");
  const { response } = await node.stateService.getBalance(
    { owner: BURN_ADDRESS, coinType }, { abort: AbortSignal.timeout(COIN_READ_TIMEOUT_MS) },
  );
  const balance = response.balance;
  if (!balance?.coinType || normalizeStructTag(balance.coinType) !== coinType) throw new Error("The burn balance is for another coin.");
  return balance.balance?.toString();
}

/**
 * A coin's supply hardly moves, but without one its market cap and every holder's share are gone. So the last
 * answer stands for ten minutes while Sui is late or down, and each read past ten seconds asks again behind it.
 */
export function keptCoinRead<Coin extends Readonly<{ coinType: string }>, T>(source: string, read: (coin: Coin) => Promise<T>, now = Date.now) {
  const cache = createReadCache<T>(CACHE_MS, 256, now, { ms: SUPPLY_KEEP_MS, label: source });
  return (coin: Coin) => optionalSource<T | undefined>(source, () => cache.read(coin.coinType, () => read(coin)), undefined);
}

const coinReads = () => processSingleton("launchpad.legacy-coin-reads", () => ({
  info: keptCoinRead("legacy_coin_info", readCoinInfo),
  burned: keptCoinRead("legacy_burn_balance", readBurnBalance),
}));

export function legacyCoinMarket(
  fields: Readonly<Record<string, unknown>> | null | undefined,
  info: Awaited<ReturnType<typeof readCoinInfo>> | undefined,
  zeroBalance: string | undefined,
  quoteUsd: string | null,
  quoteDecimals = SUI_POOL_QUOTE.decimals,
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

/** Only a live primary pool can price a prerelease pair. The extra tape has no pricing authority. */
export function activeCetusPool(fields: Readonly<Record<string, unknown>> | null | undefined) {
  return fields?.is_pause === false && typeof fields.liquidity === "string" && /^[1-9]\d{0,38}$/.test(fields.liquidity);
}

async function loadLegacyMarket(batch = pools): Promise<PoolMarketSnapshot> {
  const node = socialMainnetClient("legacy-fdv");
  const { info, burned } = coinReads();
  const [quotes, poolsRead, infos, zeroBalances] = await Promise.all([
    optionalSource("legacy_quote_usd", readQuoteUsd, null),
    optionalSource("legacy_pools", async () => {
      const { objects } = await node.core.getObjects({ objectIds: batch.map(({ objectId }) => objectId), include: { json: true }, signal: AbortSignal.timeout(COIN_READ_TIMEOUT_MS) });
      return { objects, asOfMs: Date.now() };
    }, null),
    Promise.all(batch.map(({ coin }) => info(coin))),
    Promise.all(batch.map(({ coin }) => burned(coin))),
  ]);
  const legacyFdvUsd: Record<string, string> = {};
  const legacyMarket: Record<string, LegacyCoinMarket> = {};
  const tracked: Record<string, TrackedPoolMarket> = {};
  for (const [index, { coin, objectId, type }] of batch.entries()) {
    const pool = poolsRead?.objects[index];
    const fields = pool && !(pool instanceof Error) && pool.objectId === objectId && pool.type === type
      ? pool.json
      : null;
    if ((coin === exactPool || "preview" in coin) && (!infos[index] || !activeCetusPool(fields))) continue;
    const quoteUsd = quotes?.get(coin.quote.coinType) ?? null;
    const { market, fdv } = legacyCoinMarket(fields, infos[index], zeroBalances[index], quoteUsd?.priceUsd ?? null, coin.quote.decimals);
    const snapshot = trackedPoolMarketOf(market, coin.decimals, quoteUsd, poolsRead?.asOfMs, coin.quote.decimals);
    const fdvAsOfMs = fdv === null ? undefined : snapshot?.price?.asOfMs;
    if (Object.values(market).some((value) => value !== undefined)) {
      legacyMarket[coin.coinType] = { ...market, fdvAsOfMs };
    }
    if (fdv !== null) legacyFdvUsd[coin.coinType] = fdv;
    if (snapshot) tracked[coin.coinType] = snapshot;
  }
  return { legacy: { legacyFdvUsd, legacyMarket }, tracked };
}

/** One fixed pool batch shared by Discover and launchpad market readers. */
function readPoolMarket(key = CACHE_KEY, batch = pools): Promise<PoolMarketSnapshot> {
  const local = processSingleton("launchpad.legacy-market", () => createPublicPresaleReader());
  return local(key, () =>
    optionalSource("legacy_market", () => publicReadCache("market")(key, () => loadLegacyMarket(batch), CACHE_MS), {}),
  CACHE_MS);
}

export async function readLegacyMarket(): Promise<LegacyDiscoveryMarket> {
  return (await readPoolMarket()).legacy ?? {};
}

export async function readTrackedPoolMarket(coinType?: string): Promise<TrackedPoolMarkets> {
  if (exactPool && coinType === exactPool.coinType) {
    const key = ["exact-pool-v1", coinType, exactPool.poolKey, exactPool.decimals].join(":");
    return (await readPoolMarket(key, [poolDescriptor(exactPool)])).tracked ?? {};
  }
  return (await readPoolMarket()).tracked ?? {};
}

/** Mysten's public mainnet GraphQL keeps every transaction; a full node prunes old publishes. */
const ARCHIVE_GRAPHQL_URL = "https://graphql.mainnet.sui.io/graphql";
const PUBLISH_READ_TIMEOUT_MS = 2_500;
const PUBLISH_RETRY_MS = 600_000;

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
    return publishTimes((coinType) => packagePublishedMs(client, coinType, AbortSignal.timeout(PUBLISH_READ_TIMEOUT_MS)));
  })(coinTypes);
}
